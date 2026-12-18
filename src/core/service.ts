// The one shared service layer. Rovo actions, MCP tools, the assignable agent,
// triggers and UI resolvers all call these functions and nothing else.
import { getAppContext } from '@forge/api';
import type { Decision, DecisionStatus, DriftAlert, DriftResult, ExtractInput, GraphContext, ScanReport, SourceProduct, Stats, WorkItem } from './types';
import { getSettings, getSite, rememberSite } from './config';
import { chosenTerms, extractCandidates, isDuplicate, isReversal } from './extractor';
import { checkDrift } from './drift';
import { answerMarkdown, driftCommentAdf, driftCommentMarkdown, reviewCommentAdf, reviewMarkdown, type ReviewOutcome } from './format';
import { decisionContext, getGraphDecision, syncDecision } from './graph';
import { askText } from './llm';
import * as store from './store';
import { adfToText, decisionId, inferTags, normalize, truncate, uniq } from './text';
import * as jira from './sources/jira';
import * as confluence from './sources/confluence';
import * as bitbucket from './sources/bitbucket';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export async function decisionLogUrl(): Promise<string | undefined> {
  try {
    const ctx = getAppContext();
    const base = (await getSite()).baseUrl || (await jira.jiraBaseUrl());
    if (!base) return undefined;
    return `${base}/jira/apps/${ctx.appAri.appId}/${ctx.environmentAri.environmentId}`;
  } catch {
    return undefined;
  }
}

export async function captureContext(ctx?: { cloudId?: string; siteUrl?: string }): Promise<void> {
  if (ctx?.cloudId || ctx?.siteUrl) await rememberSite({ cloudId: ctx.cloudId, baseUrl: ctx.siteUrl });
}

async function persist(d: Decision, previous?: Decision): Promise<Decision> {
  let saved = await store.saveDecision(d, previous);
  const g = await syncDecision(saved);
  if (g.synced && g.graphId) saved = await store.saveDecision({ ...saved, graphId: g.graphId, graphSyncedAt: new Date().toISOString() }, saved);
  else if (g.reason) console.log(`[decision-keeper] graph sync skipped for ${d.id}: ${g.reason}`);
  return saved;
}

// ---------------------------------------------------------------------------
// Ingest: extract -> dedupe -> supersede -> save -> graph
// ---------------------------------------------------------------------------

export interface IngestResult {
  saved: Decision[];
  superseded: Decision[];
  usedLlm: boolean;
  skipped?: string;
}

export async function ingest(input: ExtractInput): Promise<IngestResult> {
  const settings = await getSettings();
  const { candidates, usedLlm, skipped } = await extractCandidates(input, settings.confidenceThreshold, settings.llmModel);
  const result: IngestResult = { saved: [], superseded: [], usedLlm, skipped };
  const sourceKey = `${input.product}:${input.sourceId}`;
  const now = new Date().toISOString();

  for (const c of candidates) {
    const nearby = (await store.searchDecisions(`${c.title} ${c.tags.join(' ')} ${c.alternatives.join(' ')}`, { limit: 8 })).map((h) => h.decision);
    const dup = nearby.find((old) => isDuplicate(c, sourceKey, old));
    if (dup) {
      // Seen before: refresh the record from its own source, or link the new mention as related work.
      const sameSource = `${dup.source.product}:${dup.source.id}` === sourceKey;
      const linked = sameSource || dup.linkedWork.some((w) => `${w.product}:${w.id}` === sourceKey)
        ? dup.linkedWork
        : [...dup.linkedWork, { product: input.product, id: input.sourceId, url: input.url, title: input.title }];
      const next: Decision = {
        ...dup,
        summary: sameSource ? c.summary : dup.summary,
        rationale: dup.rationale || c.rationale,
        alternatives: uniq([...dup.alternatives, ...c.alternatives]),
        tags: uniq([...dup.tags, ...c.tags]).slice(0, 5),
        confidence: Math.max(dup.confidence, c.confidence),
        linkedWork: linked,
        source: sameSource ? { ...dup.source, excerpt: c.excerpt || dup.source.excerpt } : dup.source,
      };
      result.saved.push(await persist(next, dup));
      continue;
    }

    const id = decisionId(sourceKey, c.title);
    const existing = await store.getDecision(id);
    const decision: Decision = {
      id,
      title: c.title,
      summary: c.summary,
      rationale: c.rationale,
      alternatives: c.alternatives,
      tags: c.tags,
      status: 'active',
      decidedBy: uniq([input.authorAccountId].filter((x): x is string => Boolean(x))),
      decidedAt: input.date || now,
      source: { product: input.product, id: input.sourceId, url: input.url, excerpt: c.excerpt, title: input.title },
      linkedWork: input.linkedWork || [],
      confidence: c.confidence,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const reversed = nearby.find((old) => old.id !== id && isReversal(c, old));
    if (reversed) {
      decision.supersedes = reversed.id;
      const old = await persist({ ...reversed, status: 'superseded', supersededBy: id }, reversed);
      result.superseded.push(old);
      // The decision that flipped an older one gets the old choice as a rejected option.
      decision.alternatives = uniq([...decision.alternatives, ...chosenTerms(reversed)]);
    }
    result.saved.push(await persist(decision, existing));
  }
  return result;
}

// ---------------------------------------------------------------------------
// Source scanners (called by triggers, scheduled scan and the Settings page)
// ---------------------------------------------------------------------------

export async function scanConfluencePage(pageId: string, opts: { force?: boolean } = {}): Promise<IngestResult & { title?: string }> {
  const settings = await getSettings();
  if (!settings.sources.confluence) return { saved: [], superseded: [], usedLlm: false, skipped: 'confluence source disabled' };
  const page = await confluence.getPage(pageId);
  if (settings.spaces.length) {
    const key = await confluence.spaceKeyForId(page.spaceId);
    if (key && !settings.spaces.includes(key)) return { saved: [], superseded: [], usedLlm: false, skipped: `space ${key} not in scan list` };
  }
  const marker = `confluence:${page.id}:v${page.version ?? 0}`;
  if (!opts.force && (await store.alreadyProcessed(marker))) return { saved: [], superseded: [], usedLlm: false, skipped: 'version already scanned', title: page.title };
  const comments = await confluence.getPageComments(page.id);
  const text = [page.text, ...comments.map((c) => c.text)].join('\n');
  const res = await ingest({ text, product: 'confluence', sourceId: page.id, url: page.url, title: page.title, authorAccountId: page.authorId, date: page.createdAt });
  await store.markProcessed(marker);
  return { ...res, title: page.title };
}

export async function scanJiraComment(issueKey: string, commentId: string): Promise<IngestResult> {
  const settings = await getSettings();
  if (!settings.sources.jira) return { saved: [], superseded: [], usedLlm: false, skipped: 'jira source disabled' };
  const marker = `jira-comment:${issueKey}:${commentId}`;
  if (await store.alreadyProcessed(marker)) return { saved: [], superseded: [], usedLlm: false, skipped: 'comment already scanned' };
  const [comment, issue] = await Promise.all([jira.getComment(issueKey, commentId), jira.getIssue(issueKey)]);
  await store.markProcessed(marker);
  if (jira.isOwnComment(comment)) return { saved: [], superseded: [], usedLlm: false, skipped: 'own comment' };
  return ingest({
    text: adfToText(comment.body),
    product: 'jira',
    sourceId: issueKey,
    url: `${await jira.issueUrl(issueKey)}?focusedCommentId=${commentId}`,
    title: issue.fields.summary,
    authorAccountId: comment.author?.accountId,
    date: comment.created,
  });
}

/** Extract decisions from all human comments on an issue (backfill path). */
export async function scanJiraIssueComments(issueKey: string): Promise<IngestResult> {
  const comments = await jira.getComments(issueKey, 30);
  const out: IngestResult = { saved: [], superseded: [], usedLlm: false };
  for (const c of comments.filter((x) => !jira.isOwnComment(x))) {
    const r = await scanJiraComment(issueKey, c.id);
    out.saved.push(...r.saved);
    out.superseded.push(...r.superseded);
    out.usedLlm ||= r.usedLlm;
  }
  return out;
}

export async function checkDriftForIssue(issueKey: string, opts: { post?: boolean; asAccountId?: string } = {}): Promise<DriftResult> {
  const settings = await getSettings();
  const issue = await jira.getIssue(issueKey);
  const work = await jira.issueToWork(issue);
  const logUrl = await decisionLogUrl();
  return checkDrift(work, {
    settings,
    asAccountId: opts.asAccountId,
    postComment: opts.post === false ? undefined : async (r) => Boolean(await jira.postComment(issueKey, driftCommentAdf(r, logUrl))),
  });
}

export async function scanBitbucketPR(repo: string, prId: number, opts: { post?: boolean } = {}): Promise<{ ingest: IngestResult; drift?: DriftResult; work?: WorkItem }> {
  const settings = await getSettings();
  if (!settings.sources.bitbucket) return { ingest: { saved: [], superseded: [], usedLlm: false, skipped: 'bitbucket source disabled' } };
  const { workspace } = settings.bitbucket;
  if (!workspace) throw new Error('Set the Bitbucket workspace in Decision Keeper settings first.');
  const pr = await bitbucket.getPR(workspace, repo, prId);
  const work = await bitbucket.prToWork(workspace, repo, pr);
  const comments = (await bitbucket.getPRComments(workspace, repo, prId)).filter((c) => !bitbucket.isOwnBitbucketComment(c));
  const linkedWork = await Promise.all(
    bitbucket.jiraKeysIn(pr.title, pr.description, pr.source?.branch?.name).map(async (k) => ({ product: 'jira', id: k, url: await jira.issueUrl(k) })),
  );
  const marker = `bitbucket:${repo}#${prId}:${pr.updated_on}:${comments.length}`;
  let ingestRes: IngestResult = { saved: [], superseded: [], usedLlm: false, skipped: 'already scanned' };
  if (!(await store.alreadyProcessed(marker))) {
    ingestRes = await ingest({
      text: [pr.description || '', ...comments.map((c) => c.content?.raw || '')].join('\n'),
      product: 'bitbucket',
      sourceId: work.id,
      url: work.url,
      title: pr.title,
      date: pr.created_on,
      linkedWork,
    });
    await store.markProcessed(marker);
  }
  const drift = await checkDrift(work, {
    settings,
    postComment: opts.post === false ? undefined : async (r) => Boolean(await bitbucket.postPRComment(workspace, repo, prId, driftCommentMarkdown(r))),
  });
  return { ingest: ingestRes, drift, work };
}

export async function fullScan(days = 7): Promise<ScanReport> {
  const settings = await getSettings();
  const report: ScanReport = { scanned: 0, extracted: 0, saved: 0, superseded: 0, driftChecked: 0, alerts: 0, errors: [] };
  const add = (r: IngestResult) => {
    report.scanned++;
    report.saved += r.saved.length;
    report.superseded += r.superseded.length;
  };
  // Decisions first (Confluence pages and Jira comments), then drift on open work.
  if (settings.sources.confluence) {
    try {
      for (const p of await confluence.recentPages(days, settings.spaces, 40)) {
        try {
          add(await scanConfluencePage(p.id));
        } catch (e) {
          report.errors.push(`Confluence ${p.title}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      report.errors.push(`Confluence search: ${(e as Error).message}`);
    }
  }
  let issues: jira.JiraIssue[] = [];
  if (settings.sources.jira) {
    try {
      const proj = settings.projects.length ? `project in (${settings.projects.map((p) => `"${p}"`).join(',')}) AND ` : '';
      issues = await jira.searchIssues(`${proj}updated >= -${Math.max(1, days)}d ORDER BY updated DESC`, 40);
      for (const i of issues) {
        try {
          add(await scanJiraIssueComments(i.key));
        } catch (e) {
          report.errors.push(`Jira ${i.key} comments: ${(e as Error).message}`);
        }
      }
      for (const i of issues) {
        try {
          const r = await checkDriftForIssue(i.key);
          report.driftChecked++;
          report.alerts += r.alertsCreated;
        } catch (e) {
          report.errors.push(`Jira ${i.key} drift: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      report.errors.push(`Jira search: ${(e as Error).message}`);
    }
  }
  if (settings.sources.bitbucket && settings.bitbucket.workspace) {
    for (const repo of settings.bitbucket.repos) {
      try {
        for (const pr of await bitbucket.listOpenPRs(settings.bitbucket.workspace, repo, 20)) {
          const r = await scanBitbucketPR(repo, pr.id);
          add(r.ingest);
          report.driftChecked++;
          report.alerts += r.drift?.alertsCreated || 0;
        }
      } catch (e) {
        report.errors.push(`Bitbucket ${repo}: ${(e as Error).message}`);
      }
    }
  }
  report.extracted = report.saved;
  return report;
}

// ---------------------------------------------------------------------------
// Ask / list / get / record / supersede (agent + MCP + UI)
// ---------------------------------------------------------------------------

export async function askWhy(question: string, asAccountId?: string): Promise<{ answer: string; decisions: Decision[]; graph?: GraphContext }> {
  const hits = await store.searchDecisions(question, { limit: 5 });
  if (!hits.length) return { answer: answerMarkdown(question, []), decisions: [] };
  const top = hits[0].decision;
  const graph = await decisionContext(top, asAccountId);
  const facts = hits.map(({ decision: d }) => ({ title: d.title, status: d.status, decidedAt: d.decidedAt.slice(0, 10), why: d.rationale, rejected: d.alternatives, quote: d.source.excerpt, source: d.source.url }));
  const settings = await getSettings();
  const narrative = await askText(
    'You answer "why did we..." questions for a software team using ONLY the decision records given. Be short (2-4 sentences), plain words, cite each decision you use with its source URL in parentheses. If the records do not answer the question, say so. Never invent decisions.',
    `Question: ${question}\n\nDecision records:\n${JSON.stringify(facts)}`,
    settings.llmModel,
    400,
  );
  return { answer: answerMarkdown(question, hits, narrative), decisions: hits.map((h) => h.decision), graph };
}

export interface ListFilter {
  query?: string;
  tag?: string;
  status?: DecisionStatus;
  product?: SourceProduct;
  since?: string;
  limit?: number;
}

export async function listDecisions(f: ListFilter = {}): Promise<Decision[]> {
  const limit = Math.min(Math.max(f.limit || 50, 1), 500);
  let rows: Decision[];
  if (f.query && f.query.trim()) rows = (await store.searchDecisions(f.query, { limit: 100, status: f.status, tag: f.tag })).map((h) => h.decision);
  else if (f.status && !f.tag && !f.product) rows = await store.listByStatus(f.status, 100);
  else if (f.tag && !f.status && !f.product) rows = await store.listByTag(normalize(f.tag), 100);
  else if (f.product && !f.status && !f.tag) rows = await store.listByProduct(f.product, 100);
  else rows = await store.listAllDecisions();
  return rows
    .filter((d) => (!f.status || d.status === f.status) && (!f.tag || d.tags.includes(normalize(f.tag))) && (!f.product || d.source.product === f.product) && (!f.since || d.decidedAt >= f.since))
    .slice(0, limit);
}

export async function getDecisionDetail(id: string, asAccountId?: string) {
  const d = await store.getDecision(id);
  if (!d) return undefined;
  const chain: Decision[] = [];
  let cursor = d.supersedes;
  while (cursor && chain.length < 10) {
    const older = await store.getDecision(cursor);
    if (!older) break;
    chain.push(older);
    cursor = older.supersedes;
  }
  const newer = d.supersededBy ? await store.getDecision(d.supersededBy) : undefined;
  const [alerts, graphObject, graph] = await Promise.all([store.listAlertsForDecision(id), getGraphDecision(id), decisionContext(d, asAccountId)]);
  return { decision: d, olderChain: chain, newer, alerts, graphObject, graph };
}

export interface RecordInput {
  title: string;
  rationale?: string;
  summary?: string;
  alternatives?: string[] | string;
  tags?: string[] | string;
  sourceUrl?: string;
  accountId?: string;
  status?: DecisionStatus;
  context?: { product: SourceProduct; id: string; url?: string; title?: string };
}

function listOf(v?: string[] | string): string[] {
  if (!v) return [];
  return (Array.isArray(v) ? v : v.split(/[,;\n]/)).map((s) => s.trim()).filter(Boolean);
}

export async function recordDecision(input: RecordInput): Promise<{ decision: Decision; superseded?: Decision; duplicateOf?: Decision }> {
  const title = truncate((input.title || '').trim(), 100);
  if (title.length < 4) throw new Error('A decision needs a short title, for example "Use Postgres instead of MongoDB".');
  const now = new Date().toISOString();
  const alternatives = listOf(input.alternatives);
  const rationale = (input.rationale || '').trim();
  const tags = uniq([...listOf(input.tags).map((t) => normalize(t).replace(/\s+/g, '-')), ...inferTags(`${title} ${rationale} ${alternatives.join(' ')}`)]).slice(0, 5);
  const product: SourceProduct = input.context?.product || 'manual';
  const sourceId = input.context?.id || `manual-${Date.now().toString(36)}`;
  const nearby = (await store.searchDecisions(`${title} ${tags.join(' ')}`, { limit: 8 })).map((h) => h.decision);
  const dup = nearby.find((old) => isDuplicate({ title, tags }, `${product}:${sourceId}`, old) && old.status === 'active');
  if (dup) return { decision: dup, duplicateOf: dup };
  const decision: Decision = {
    id: decisionId(`${product}:${sourceId}`, title),
    title,
    summary: input.summary?.trim() || title,
    rationale,
    alternatives,
    tags: tags.length ? tags : ['general'],
    status: input.status || 'active',
    decidedBy: input.accountId ? [input.accountId] : [],
    decidedAt: now,
    source: { product, id: sourceId, url: input.sourceUrl || input.context?.url || (await decisionLogUrl()) || '', excerpt: rationale ? `${title}. ${rationale}` : title, title: input.context?.title },
    linkedWork: input.context && input.context.product === 'jira' ? [{ product: 'jira', id: input.context.id, url: input.context.url || '' }] : [],
    confidence: 1,
    createdAt: now,
    updatedAt: now,
  };
  const reversed = nearby.find((old) => isReversal(decision, old));
  let superseded: Decision | undefined;
  if (reversed) {
    decision.supersedes = reversed.id;
    superseded = await persist({ ...reversed, status: 'superseded', supersededBy: decision.id }, reversed);
    await closeAlertsFor(reversed.id);
  }
  return { decision: await persist(decision), superseded };
}

async function closeAlertsFor(decisionId: string): Promise<void> {
  const alerts = await store.listAlertsForDecision(decisionId);
  await Promise.all(alerts.filter((a) => a.state === 'open').map((a) => store.saveAlert({ ...a, state: 'superseded' })));
}

export async function markSuperseded(oldId: string, newId: string): Promise<{ old: Decision; replacement: Decision }> {
  const [old, replacement] = await Promise.all([store.getDecision(oldId), store.getDecision(newId)]);
  if (!old) throw new Error(`No decision with id ${oldId}`);
  if (!replacement) throw new Error(`No decision with id ${newId}`);
  if (oldId === newId) throw new Error('A decision cannot supersede itself.');
  const savedOld = await persist({ ...old, status: 'superseded', supersededBy: newId }, old);
  const savedNew = await persist({ ...replacement, supersedes: oldId, status: replacement.status === 'proposed' ? 'active' : replacement.status }, replacement);
  await closeAlertsFor(oldId);
  return { old: savedOld, replacement: savedNew };
}

export async function setDecisionStatus(id: string, status: DecisionStatus): Promise<Decision> {
  const d = await store.getDecision(id);
  if (!d) throw new Error(`No decision with id ${id}`);
  if (status !== 'active') await closeAlertsFor(id);
  return persist({ ...d, status }, d);
}

// ---------------------------------------------------------------------------
// Alerts, panels, stats
// ---------------------------------------------------------------------------

export async function setAlertState(alertId: string, state: DriftAlert['state']): Promise<DriftAlert> {
  const a = await store.getAlert(alertId);
  if (!a) throw new Error(`No alert with id ${alertId}`);
  return store.saveAlert({ ...a, state });
}

export async function issuePanelData(issueKey: string) {
  const issue = await jira.getIssue(issueKey);
  const work = await jira.issueToWork(issue);
  const alerts = (await store.listAlertsForTarget('jira', issueKey)).filter((a) => a.state === 'open' || a.state === 'acknowledged');
  const hits = await store.searchDecisions(`${work.title} ${work.description}`, { limit: 6 });
  const linked = (await store.listAllDecisions()).filter((d) => d.linkedWork.some((w) => w.id === issueKey) || (d.source.product === 'jira' && d.source.id === issueKey));
  const seen = new Set<string>();
  const related = [...linked, ...hits.filter((h) => h.score >= 2).map((h) => h.decision)].filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true))).slice(0, 8);
  return { issueKey, title: work.title, alerts, related, logUrl: await decisionLogUrl() };
}

export async function pageBylineData(pageId: string) {
  const decisions = await store.listBySource('confluence', pageId);
  return { pageId, decisions, logUrl: await decisionLogUrl() };
}

export async function stats(): Promise<Stats> {
  const all = await store.listAllDecisions();
  const open = await store.listAlertsByState('open', 100);
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const byProduct: Record<string, number> = {};
  const tagCounts = new Map<string, number>();
  for (const d of all) {
    byProduct[d.source.product] = (byProduct[d.source.product] || 0) + 1;
    d.tags.forEach((t) => tagCounts.set(t, (tagCounts.get(t) || 0) + 1));
  }
  return {
    totalDecisions: all.length,
    activeDecisions: all.filter((d) => d.status === 'active').length,
    openAlerts: open.length,
    supersededThisMonth: all.filter((d) => d.status === 'superseded' && d.updatedAt >= monthStart.toISOString()).length,
    byProduct,
    byTag: [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([tag, count]) => ({ tag, count })),
    graphSynced: all.filter((d) => d.graphId).length,
  };
}

export async function resyncGraph(): Promise<{ synced: number; failed: number; reason?: string }> {
  let synced = 0;
  let failed = 0;
  let reason: string | undefined;
  for (const d of await store.listAllDecisions()) {
    const r = await syncDecision(d);
    if (r.synced) {
      synced++;
      await store.saveDecision({ ...d, graphId: r.graphId, graphSyncedAt: new Date().toISOString() }, d);
    } else {
      failed++;
      reason = r.reason;
    }
  }
  return { synced, failed, reason };
}

// ---------------------------------------------------------------------------
// Assignable agent: review a Jira work item assigned to Decision Keeper
// ---------------------------------------------------------------------------

export async function reviewAssignedIssue(issueKey: string, userAccountId?: string): Promise<{ markdown: string; outcome: ReviewOutcome }> {
  const issue = await jira.getIssue(issueKey);
  if (userAccountId && !(await jira.userCanBrowse(userAccountId, issue.key))) {
    throw new Error(`You do not have permission to view ${issueKey}.`);
  }
  // Run drift without its own comment: the review posts one combined comment.
  // Web-trigger bridge has no user session, so no user-scoped graph read here.
  const result = await checkDriftForIssue(issueKey, { post: false });
  const related = (await Promise.all(result.candidates.slice(0, 5).map((c) => store.getDecision(c.id)))).filter((d): d is Decision => Boolean(d));
  const hasConflicts = result.conflicts.length > 0;
  const reporter = issue.fields.reporter?.accountId;
  const outcome: ReviewOutcome = {
    issueKey,
    result,
    related,
    labelAdded: false,
    nextStep: hasConflicts
      ? `Talk to the people behind "${result.conflicts[0].decisionTitle}" before starting. If the decision has changed, record the new decision so it supersedes the old one; otherwise rescope this work.`
      : related.length
        ? 'Go ahead. Keep the related decisions above in mind.'
        : 'Go ahead. No recorded decision covers this work yet; if it makes a lasting choice, record it.',
  };
  await jira.postComment(issueKey, reviewCommentAdf(outcome));
  await Promise.all(result.conflicts.map((c) => markAlertCommented(c.decisionId, issueKey)));
  try {
    await jira.addLabel(issueKey, 'decision-checked');
    outcome.labelAdded = true;
  } catch (e) {
    console.warn('[decision-keeper] label failed', (e as Error).message);
  }
  if (hasConflicts && reporter) {
    try {
      await jira.assignIssue(issueKey, reporter);
      outcome.handedBackTo = reporter;
    } catch (e) {
      console.warn('[decision-keeper] hand back failed', (e as Error).message);
    }
  }
  return { markdown: reviewMarkdown(outcome), outcome };
}

async function markAlertCommented(decisionId: string, issueKey: string): Promise<void> {
  const a = await store.findAlertByPair(decisionId, 'jira', issueKey);
  if (a && !a.commentPosted) await store.saveAlert({ ...a, commentPosted: true });
}
