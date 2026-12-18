// Rovo action handlers. The same action modules back three surfaces:
//  - the Decision Keeper rovo:agent (actions list)
//  - the rovo:skill modules (dependencies.tools)
//  - the rovo:mcp server (tools list) for Rovo Studio agents and external MCP clients
// Every handler returns JSON with a short `summary` string plus structured data.
import * as svc from '../core/service';
import { parsePrKey } from '../core/sources/bitbucket';
import type { Decision, DecisionStatus, SourceProduct } from '../core/types';
import { truncate } from '../core/text';

interface ActionContext {
  accountId?: string;
  cloudId?: string;
}

interface ActionPayload {
  context?: {
    cloudId?: string;
    jira?: { issueKey?: string | number; url?: string; projectKey?: string };
    confluence?: { contentId?: string; url?: string };
  };
  [input: string]: unknown;
}

const STATUSES: DecisionStatus[] = ['active', 'superseded', 'reverted', 'proposed'];
const PRODUCTS: SourceProduct[] = ['confluence', 'jira', 'bitbucket', 'manual'];

function str(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s && s !== 'undefined' && s !== 'null' ? s : undefined;
}

/** Compact, link-carrying view of a decision for agents. */
export function brief(d: Decision) {
  return {
    id: d.id,
    title: d.title,
    status: d.status,
    decidedAt: d.decidedAt.slice(0, 10),
    why: truncate(d.rationale, 280),
    rejected: d.alternatives,
    tags: d.tags,
    source: { product: d.source.product, id: d.source.id, url: d.source.url },
    quote: truncate(d.source.excerpt, 240),
    supersedes: d.supersedes,
    supersededBy: d.supersededBy,
  };
}

async function prep(payload: ActionPayload, context?: ActionContext) {
  await svc.captureContext({ cloudId: payload.context?.cloudId || context?.cloudId });
}

function fail(message: string) {
  console.warn(`[decision-keeper] action error: ${message}`);
  return { summary: message, error: message };
}

// ---------------------------------------------------------------------------

export async function askWhy(payload: ActionPayload, context?: ActionContext) {
  try {
    await prep(payload, context);
    const question = str(payload.question);
    if (!question) return fail('Ask a question, for example "Why did we choose Postgres?"');
    const r = await svc.askWhy(question, context?.accountId);
    return {
      summary: r.decisions.length ? `Found ${r.decisions.length} decision(s). Cite the source links when answering.` : 'No recorded decision matches this question.',
      answer: r.answer,
      decisions: r.decisions.map(brief),
      teamworkGraph: r.graph,
    };
  } catch (e) {
    return fail(`askWhy failed: ${(e as Error).message}`);
  }
}

export async function listDecisions(payload: ActionPayload, context?: ActionContext) {
  try {
    await prep(payload, context);
    const status = str(payload.status)?.toLowerCase() as DecisionStatus | undefined;
    const product = str(payload.product)?.toLowerCase() as SourceProduct | undefined;
    const limit = Math.min(Number(payload.limit) || 10, 50);
    const rows = await svc.listDecisions({
      tag: str(payload.tag)?.toLowerCase(),
      status: status && STATUSES.includes(status) ? status : undefined,
      product: product && PRODUCTS.includes(product) ? product : undefined,
      query: str(payload.query),
      limit,
    });
    return {
      summary: rows.length ? `${rows.length} decision(s)${payload.tag ? ` tagged ${payload.tag}` : ''}${status ? ` with status ${status}` : ''}.` : 'No decisions match those filters.',
      decisions: rows.map(brief),
    };
  } catch (e) {
    return fail(`listDecisions failed: ${(e as Error).message}`);
  }
}

export async function getDecision(payload: ActionPayload, context?: ActionContext) {
  try {
    await prep(payload, context);
    const id = str(payload.decisionId) || str(payload.id);
    if (!id) return fail('Give a decisionId (it starts with dk_).');
    const detail = await svc.getDecisionDetail(id, context?.accountId);
    if (!detail) return fail(`No decision with id ${id}.`);
    return {
      summary: `${detail.decision.title} (${detail.decision.status}). Source: ${detail.decision.source.url}`,
      decision: { ...brief(detail.decision), summary: detail.decision.summary, rationale: detail.decision.rationale, decidedBy: detail.decision.decidedBy, linkedWork: detail.decision.linkedWork },
      supersedeChain: detail.olderChain.map(brief),
      replacedBy: detail.newer ? brief(detail.newer) : undefined,
      driftAlerts: detail.alerts.map((a) => ({ id: a.id, target: a.target, severity: a.severity, state: a.state, reason: a.reason })),
      teamworkGraph: { object: detail.graphObject.found ? { id: detail.decision.graphId, indexStatus: detail.graphObject.indexStatus } : { reason: detail.graphObject.reason }, context: detail.graph },
    };
  } catch (e) {
    return fail(`getDecision failed: ${(e as Error).message}`);
  }
}

export async function checkDrift(payload: ActionPayload, context?: ActionContext) {
  try {
    await prep(payload, context);
    const pr = str(payload.prId);
    const issueKey = str(payload.issueKey) || (pr ? undefined : str(payload.context?.jira?.issueKey));
    if (pr) {
      const parsed = parsePrKey(pr) || (str(payload.repo) ? { repo: str(payload.repo)!, id: Number(pr.replace(/\D/g, '')) } : undefined);
      if (!parsed || !parsed.id) return fail('Give the pull request as repo#id, for example web-api#7.');
      const r = await svc.scanBitbucketPR(parsed.repo, parsed.id);
      const d = r.drift;
      return {
        summary: d?.conflicts.length ? `${d.conflicts.length} conflict(s) with past decisions in ${parsed.repo}#${parsed.id}.` : `No conflicts found for ${parsed.repo}#${parsed.id}.`,
        work: d?.work,
        conflicts: d?.conflicts || [],
        relatedDecisions: d?.candidates || [],
        commentPosted: d?.commentPosted || false,
      };
    }
    if (!issueKey || !/^[A-Z][A-Z0-9]+-\d+$/i.test(issueKey)) return fail('Give a Jira issue key (like DK-12) or a pull request (repo#id).');
    const r = await svc.checkDriftForIssue(issueKey.toUpperCase(), { asAccountId: context?.accountId });
    return {
      summary: r.conflicts.length ? `${r.conflicts.length} conflict(s) with past decisions in ${r.work.id}.` : `No conflicts found for ${r.work.id}. Checked ${r.candidates.length} related decision(s).`,
      work: r.work,
      conflicts: r.conflicts,
      relatedDecisions: r.candidates,
      commentPosted: r.commentPosted,
      teamworkGraph: r.graphContext,
    };
  } catch (e) {
    return fail(`checkDrift failed: ${(e as Error).message}`);
  }
}

export async function recordDecision(payload: ActionPayload, context?: ActionContext) {
  try {
    await prep(payload, context);
    const title = str(payload.title);
    if (!title) return fail('A decision needs a title, for example "Use Postgres instead of MongoDB".');
    const jiraKey = str(payload.context?.jira?.issueKey);
    const pageId = str(payload.context?.confluence?.contentId);
    const r = await svc.recordDecision({
      title,
      rationale: str(payload.rationale),
      alternatives: str(payload.alternatives),
      tags: str(payload.tags),
      sourceUrl: str(payload.sourceUrl),
      accountId: context?.accountId,
      context: jiraKey
        ? { product: 'jira', id: jiraKey, url: str(payload.context?.jira?.url) }
        : pageId
          ? { product: 'confluence', id: pageId, url: str(payload.context?.confluence?.url) }
          : undefined,
    });
    if (r.duplicateOf) return { summary: `This decision is already recorded as "${r.duplicateOf.title}".`, decision: brief(r.duplicateOf), duplicate: true };
    return {
      summary: `Recorded "${r.decision.title}".${r.superseded ? ` It supersedes "${r.superseded.title}".` : ''}`,
      decision: brief(r.decision),
      superseded: r.superseded ? brief(r.superseded) : undefined,
    };
  } catch (e) {
    return fail(`recordDecision failed: ${(e as Error).message}`);
  }
}

export async function markSuperseded(payload: ActionPayload, context?: ActionContext) {
  try {
    await prep(payload, context);
    const oldId = str(payload.decisionId);
    const newId = str(payload.newDecisionId);
    if (!oldId || !newId) return fail('Give both decisionId (old) and newDecisionId (replacement).');
    const r = await svc.markSuperseded(oldId, newId);
    return { summary: `"${r.old.title}" is now superseded by "${r.replacement.title}".`, old: brief(r.old), replacement: brief(r.replacement) };
  } catch (e) {
    return fail(`markSuperseded failed: ${(e as Error).message}`);
  }
}
