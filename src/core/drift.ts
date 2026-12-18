// Drift checker: does new work (Jira issue or Bitbucket PR) go against a past decision?
import type { Decision, DriftAlert, DriftResult, Settings, Severity, WorkItem } from './types';
import { askJson } from './llm';
import { findAlertByPair, listByTag, saveAlert, searchDecisions } from './store';
import { workContext } from './graph';
import { hash, heuristicConflicts, inferTags, severityRank, truncate, uniq } from './text';

const DRIFT_SYSTEM = `You compare new engineering work against past team decisions.
Flag a conflict only when the work clearly goes against a decision: it adopts an option the team rejected,
breaks a rule the decision set, or undoes the decision without saying so. Similar topic alone is NOT a conflict.
Return JSON only: [{"decisionId":"...","reason":"one short sentence naming what conflicts","severity":"low|medium|high"}]
Use high when the work directly does what the decision ruled out. Return [] if nothing conflicts.`;

function workText(w: WorkItem): string {
  return [w.title, w.description, (w.changedFiles || []).slice(0, 40).join(' ')].join('\n');
}

/** Up to 10 candidate decisions: keyword ranking plus tag partitions. */
export async function findCandidates(work: WorkItem, extraQuery = ''): Promise<Array<{ decision: Decision; score: number }>> {
  const text = `${workText(work)} ${extraQuery}`;
  const ranked = await searchDecisions(text, { limit: 10, status: 'active' });
  const have = new Set(ranked.map((r) => r.decision.id));
  const tags = inferTags(text).slice(0, 3);
  for (const tag of tags) {
    if (ranked.length >= 10) break;
    const byTag = await listByTag(tag, 10);
    for (const d of byTag) {
      if (ranked.length >= 10) break;
      if (d.status === 'active' && !have.has(d.id)) {
        ranked.push({ decision: d, score: 0.5 });
        have.add(d.id);
      }
    }
  }
  return ranked.slice(0, 10);
}

export interface DriftOptions {
  settings: Settings;
  postComment?: (result: DriftResult) => Promise<boolean>; // posts once per new set of alerts
  asAccountId?: string; // user for Teamwork Graph reads
  persist?: boolean; // create DriftAlert records (default true)
}

export async function checkDrift(work: WorkItem, opts: DriftOptions): Promise<DriftResult> {
  const graphContext = await workContext(work, opts.asAccountId);
  const related = graphContext.relatedWork.map((r) => r.title).join(' ');
  const candidates = await findCandidates(work, related);
  const decisions = candidates.map((c) => c.decision);
  const byId = new Map(decisions.map((d) => [d.id, d]));

  const base: DriftResult = {
    work: { product: work.product, id: work.id, url: work.url, title: work.title },
    candidates: candidates.map(({ decision: d, score }) => ({ id: d.id, title: d.title, status: d.status, url: d.source.url, score })),
    conflicts: [],
    alertsCreated: 0,
    commentPosted: false,
    graphContext,
    usedLlm: false,
  };
  if (!decisions.length) return base;

  // 1) deterministic signal
  const heuristic = heuristicConflicts(work, decisions);
  // 2) LLM judgement over the same candidates
  const payload = decisions.map((d) => ({ decisionId: d.id, title: d.title, summary: truncate(d.summary, 300), rationale: truncate(d.rationale, 300), rejectedOptions: d.alternatives }));
  const llm = await askJson<Array<{ decisionId: string; reason: string; severity: Severity }>>(
    DRIFT_SYSTEM,
    `Past team decisions:\n${JSON.stringify(payload)}\n\nNew work item (${work.product} ${work.id}):\nTitle: ${work.title}\nDescription: ${truncate(work.description, 3000)}\n${work.changedFiles?.length ? `Changed files: ${work.changedFiles.slice(0, 40).join(', ')}` : ''}`,
    opts.settings.llmModel,
    700,
  );
  const merged = new Map<string, { decisionId: string; reason: string; severity: Severity }>();
  if (llm.ok && Array.isArray(llm.value)) {
    base.usedLlm = true;
    for (const c of llm.value) {
      if (!c || !byId.has(c.decisionId)) continue;
      const severity: Severity = ['low', 'medium', 'high'].includes(c.severity) ? c.severity : 'medium';
      merged.set(c.decisionId, { decisionId: c.decisionId, reason: truncate(String(c.reason || 'Goes against this decision.'), 300), severity });
    }
    // Keep strong deterministic hits the model missed, one level softer.
    for (const h of heuristic) {
      if (!merged.has(h.decisionId) && h.severity === 'high') merged.set(h.decisionId, { ...h, severity: 'medium' });
    }
  } else {
    heuristic.forEach((h) => merged.set(h.decisionId, h));
  }

  base.conflicts = [...merged.values()]
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity))
    .map((c) => {
      const d = byId.get(c.decisionId)!;
      return { ...c, decisionTitle: d.title, decisionUrl: d.source.url, excerpt: d.source.excerpt };
    });

  if (opts.persist === false) return base;

  // 3) persist alerts; never alert twice for the same decision/work pair
  const minRank = severityRank(opts.settings.minCommentSeverity);
  const fresh: DriftAlert[] = [];
  for (const c of base.conflicts) {
    if (severityRank(c.severity) < Math.min(minRank, 2)) continue; // low severity is shown, not alerted
    const existing = await findAlertByPair(c.decisionId, work.product, work.id);
    if (existing) continue;
    const now = new Date().toISOString();
    const alert = await saveAlert({
      id: `da_${hash(`${c.decisionId}|${work.product}:${work.id}`)}`,
      decisionId: c.decisionId,
      decisionTitle: c.decisionTitle,
      decisionUrl: c.decisionUrl,
      target: { product: work.product, id: work.id, url: work.url, title: work.title },
      reason: c.reason,
      severity: c.severity,
      state: 'open',
      commentPosted: false,
      createdAt: now,
      updatedAt: now,
    });
    fresh.push(alert);
  }
  base.alertsCreated = fresh.length;

  const commentWorthy = fresh.filter((a) => severityRank(a.severity) >= minRank);
  if (commentWorthy.length && opts.postComment && opts.settings.postComments) {
    const ids = new Set(commentWorthy.map((a) => a.decisionId));
    const subset: DriftResult = { ...base, conflicts: base.conflicts.filter((c) => ids.has(c.decisionId)) };
    try {
      base.commentPosted = await opts.postComment(subset);
      if (base.commentPosted) await Promise.all(commentWorthy.map((a) => saveAlert({ ...a, commentPosted: true })));
    } catch (e) {
      console.warn('[decision-keeper] could not post drift comment', (e as Error).message);
    }
  }
  return base;
}

export function relatedDecisionIds(result: DriftResult): string[] {
  return uniq([...result.conflicts.map((c) => c.decisionId), ...result.candidates.map((c) => c.id)]);
}
