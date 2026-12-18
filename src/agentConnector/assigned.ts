// Bridge for the assignable agent (rovo:agentConnector).
//
// Jira talks A2A (JSON-RPC) to our small remote service (../../remote). The
// remote verifies the Forge Invocation Token, then calls THIS web trigger with
// the work item key and the invoking user. All logic stays in src/core:
//   read ticket -> checkDrift -> one comment -> label decision-checked
//   -> hand back to reporter when conflicts exist.
// Chat messages (no work item) are answered with askWhy.
import { getWebhookSecret } from '../core/config';
import { askWhy, resyncGraph, reviewAssignedIssue } from '../core/service';
import { enqueue } from '../triggers/common';

interface WebTriggerRequest {
  body?: string;
  headers?: Record<string, string[]>;
}

interface BridgeBody {
  issueKey?: string;
  userAccountId?: string;
  invocationType?: string;
  text?: string;
  cloudId?: string;
  action?: 'full-scan' | 'resync-graph';
  days?: number;
}

const reply = (statusCode: number, body: unknown) => ({ statusCode, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(body) });

export async function agentBridge(req: WebTriggerRequest) {
  const secret = req.headers?.['x-dk-secret']?.[0];
  if (!secret || secret !== (await getWebhookSecret())) return reply(401, { error: 'bad secret' });
  let body: BridgeBody;
  try {
    body = JSON.parse(req.body || '{}') as BridgeBody;
  } catch {
    return reply(400, { error: 'invalid JSON' });
  }
  try {
    // Operator command (same secret): queue a backfill scan, e.g. right after install.
    if (body.action === 'full-scan') {
      const days = Math.min(Math.max(Number(body.days) || 30, 1), 365);
      await enqueue([{ kind: 'full-scan', days }]);
      return reply(202, { state: 'queued', days });
    }
    if (body.action === 'resync-graph') return reply(200, { state: 'completed', ...(await resyncGraph()) });
    if (body.issueKey && /^[A-Z][A-Z0-9]+-\d+$/.test(body.issueKey)) {
      const r = await reviewAssignedIssue(body.issueKey, body.userAccountId);
      return reply(200, {
        state: 'completed',
        markdown: r.markdown,
        conflicts: r.outcome.result.conflicts.length,
        handedBack: Boolean(r.outcome.handedBackTo),
      });
    }
    const question = (body.text || '').trim();
    if (!question) return reply(200, { state: 'input-required', markdown: 'Assign me a Jira work item, or ask me why the team made a choice (for example "why did we pick Postgres?").' });
    const r = await askWhy(question, body.userAccountId);
    return reply(200, { state: 'completed', markdown: r.answer });
  } catch (e) {
    const message = (e as Error).message;
    console.error('[decision-keeper] agent bridge failed', message);
    const denied = /permission/i.test(message);
    return reply(denied ? 403 : 500, { state: denied ? 'rejected' : 'failed', markdown: denied ? message : `I could not finish the review: ${message}` });
  }
}
