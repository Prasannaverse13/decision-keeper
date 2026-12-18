import Resolver from '@forge/resolver';
import { webTrigger } from '@forge/api';
import * as svc from '../core/service';
import { getBitbucketToken, getGraphConnection, getSettings, getSite, getWebhookSecret, rotateWebhookSecret, saveSettings, setBitbucketToken } from '../core/config';
import { enqueue } from '../triggers/common';
import { listAlertsByState } from '../core/store';
import type { DecisionStatus, Settings, SourceProduct } from '../core/types';

interface Ctx {
  accountId?: string;
  cloudId?: string;
  siteUrl?: string;
  moduleKey?: string;
  extension?: { issue?: { key?: string; id?: string }; content?: { id?: string }; type?: string };
}

const ADMIN_MODULE = 'dk-settings';
const resolver = new Resolver();

function ctxOf(req: { context: unknown }): Ctx {
  return (req.context || {}) as Ctx;
}

async function remember(req: { context: unknown }) {
  const c = ctxOf(req);
  await svc.captureContext({ cloudId: c.cloudId, siteUrl: c.siteUrl });
  return c;
}

function requireAdmin(c: Ctx) {
  if (c.moduleKey !== ADMIN_MODULE) throw new Error('This action is only available from the Decision Keeper settings page.');
}

/** Errors come back as { error } so the UI can show a clear message instead of a crash. */
function safe<P, R>(fn: (payload: P, c: Ctx) => Promise<R>) {
  return async (req: { payload: unknown; context: unknown }) => {
    try {
      const c = await remember(req);
      return await fn((req.payload || {}) as P, c);
    } catch (e) {
      const message = (e as Error).message || 'Something went wrong';
      console.error('[decision-keeper] resolver error:', message);
      return { error: message };
    }
  };
}

// --- Jira issue panel ------------------------------------------------------
resolver.define(
  'issuePanel',
  safe(async (_p: unknown, c) => {
    const key = c.extension?.issue?.key;
    if (!key) throw new Error('Open this panel on a Jira work item.');
    return svc.issuePanelData(key);
  }),
);

resolver.define(
  'runDriftCheck',
  safe(async (_p: unknown, c) => {
    const key = c.extension?.issue?.key;
    if (!key) throw new Error('Open this panel on a Jira work item.');
    const result = await svc.checkDriftForIssue(key, { asAccountId: c.accountId });
    return { result, panel: await svc.issuePanelData(key) };
  }),
);

resolver.define(
  'setAlertState',
  safe(async (p: { alertId: string; state: 'acknowledged' | 'dismissed' | 'open' }) => {
    if (!['acknowledged', 'dismissed', 'open'].includes(p.state)) throw new Error('Unknown alert state');
    return svc.setAlertState(p.alertId, p.state);
  }),
);

// --- Confluence byline -----------------------------------------------------
resolver.define(
  'byline',
  safe(async (_p: unknown, c) => {
    const id = c.extension?.content?.id;
    if (!id) throw new Error('Open this on a Confluence page.');
    return svc.pageBylineData(String(id));
  }),
);

resolver.define(
  'scanPage',
  safe(async (_p: unknown, c) => {
    const id = c.extension?.content?.id;
    if (!id) throw new Error('Open this on a Confluence page.');
    const r = await svc.scanConfluencePage(String(id), { force: true });
    return { saved: r.saved.length, superseded: r.superseded.length, skipped: r.skipped, byline: await svc.pageBylineData(String(id)) };
  }),
);

// --- Shared: record, list, detail, status ------------------------------------
resolver.define(
  'recordDecision',
  safe(async (p: { title: string; rationale?: string; alternatives?: string; tags?: string; sourceUrl?: string }, c) => {
    const pageId = c.extension?.content?.id;
    const issueKey = c.extension?.issue?.key;
    return svc.recordDecision({
      ...p,
      accountId: c.accountId,
      context: issueKey ? { product: 'jira', id: issueKey } : pageId ? { product: 'confluence', id: String(pageId) } : undefined,
    });
  }),
);

resolver.define(
  'listDecisions',
  safe(async (p: { query?: string; tag?: string; status?: DecisionStatus; product?: SourceProduct; since?: string; limit?: number }) => svc.listDecisions({ ...p, limit: p.limit || 200 })),
);

resolver.define(
  'getDecision',
  safe(async (p: { id: string }, c) => {
    const d = await svc.getDecisionDetail(p.id, c.accountId);
    if (!d) throw new Error('That decision no longer exists.');
    return d;
  }),
);

resolver.define('stats', safe(async () => svc.stats()));

resolver.define(
  'askWhy',
  safe(async (p: { question: string }, c) => svc.askWhy(p.question, c.accountId)),
);

resolver.define(
  'setDecisionStatus',
  safe(async (p: { id: string; status: DecisionStatus }) => svc.setDecisionStatus(p.id, p.status)),
);

resolver.define(
  'markSuperseded',
  safe(async (p: { oldId: string; newId: string }) => svc.markSuperseded(p.oldId, p.newId)),
);

resolver.define(
  'openAlerts',
  safe(async () => {
    return listAlertsByState('open', 50);
  }),
);

// --- Admin settings (only from the jira:adminPage module) --------------------
resolver.define(
  'adminInfo',
  safe(async (_p: unknown, c) => {
    requireAdmin(c);
    const [settings, graph, site, secret, hasToken] = await Promise.all([getSettings(), getGraphConnection(), getSite(), getWebhookSecret(), getBitbucketToken()]);
    let bitbucketWebhook = '';
    let agentBridge = '';
    try {
      bitbucketWebhook = `${await webTrigger.getUrl('bitbucket-webhook')}?secret=${secret}`;
      agentBridge = await webTrigger.getUrl('agent-bridge');
    } catch (e) {
      console.warn('[decision-keeper] web trigger URL unavailable', (e as Error).message);
    }
    return { settings, graph, site, bitbucketConnected: Boolean(hasToken), bitbucketWebhook, agentBridge, agentSecret: secret, stats: await svc.stats() };
  }),
);

resolver.define(
  'saveSettings',
  safe(async (p: Partial<Settings>, c) => {
    requireAdmin(c);
    return saveSettings(p);
  }),
);

resolver.define(
  'setBitbucketToken',
  safe(async (p: { token?: string }, c) => {
    requireAdmin(c);
    await setBitbucketToken(p.token);
    return { connected: Boolean(p.token && p.token.trim()) };
  }),
);

resolver.define(
  'runFullScan',
  safe(async (p: { days?: number }, c) => {
    requireAdmin(c);
    const days = Math.min(Math.max(Number(p.days) || 30, 1), 365);
    await enqueue([{ kind: 'full-scan', days }]);
    return { queued: true, days };
  }),
);

resolver.define(
  'resyncGraph',
  safe(async (_p: unknown, c) => {
    requireAdmin(c);
    return svc.resyncGraph();
  }),
);

resolver.define(
  'rotateSecret',
  safe(async (_p: unknown, c) => {
    requireAdmin(c);
    await rotateWebhookSecret();
    return { rotated: true };
  }),
);

export const handler = resolver.getDefinitions();
