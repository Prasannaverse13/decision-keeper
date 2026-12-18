import { randomBytes } from 'node:crypto';
import { kvs } from '@forge/kvs';
import type { Settings } from './types';

const SETTINGS_KEY = 'dk:settings';
const SITE_KEY = 'dk:site';
const GRAPH_KEY = 'dk:graph-connection';
const BITBUCKET_SECRET = 'dk:bitbucket-token';
const WEBHOOK_SECRET = 'dk:webhook-secret';

export const DEFAULT_SETTINGS: Settings = {
  sources: { confluence: true, jira: true, bitbucket: true },
  confidenceThreshold: 0.6,
  spaces: [],
  projects: [],
  postComments: true,
  minCommentSeverity: 'medium',
  llmModel: 'claude-haiku-5-5',
  bitbucket: { workspace: '', repos: [] },
};

export async function getSettings(): Promise<Settings> {
  const saved = (await kvs.get<Partial<Settings>>(SETTINGS_KEY)) || {};
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    sources: { ...DEFAULT_SETTINGS.sources, ...(saved.sources || {}) },
    bitbucket: { ...DEFAULT_SETTINGS.bitbucket, ...(saved.bitbucket || {}) },
  };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await getSettings();
  const next: Settings = {
    ...current,
    ...patch,
    sources: { ...current.sources, ...(patch.sources || {}) },
    bitbucket: { ...current.bitbucket, ...(patch.bitbucket || {}) },
  };
  next.confidenceThreshold = Math.min(0.95, Math.max(0.3, Number(next.confidenceThreshold) || 0.6));
  next.spaces = (next.spaces || []).map((s) => s.trim().toUpperCase()).filter(Boolean);
  next.projects = (next.projects || []).map((s) => s.trim().toUpperCase()).filter(Boolean);
  await kvs.set(SETTINGS_KEY, next);
  return next;
}

export interface SiteInfo {
  baseUrl?: string; // https://site.atlassian.net
  cloudId?: string;
}

export async function getSite(): Promise<SiteInfo> {
  return (await kvs.get<SiteInfo>(SITE_KEY)) || {};
}

export async function rememberSite(info: SiteInfo): Promise<void> {
  if (!info.baseUrl && !info.cloudId) return;
  const cur = await getSite();
  const next = { ...cur, ...Object.fromEntries(Object.entries(info).filter(([, v]) => Boolean(v))) };
  if (next.baseUrl !== cur.baseUrl || next.cloudId !== cur.cloudId) await kvs.set(SITE_KEY, next);
}

export interface GraphConnection {
  connectionId: string;
  name?: string;
  connectedAt: string;
}

export async function getGraphConnection(): Promise<GraphConnection | undefined> {
  return kvs.get<GraphConnection>(GRAPH_KEY);
}

export async function setGraphConnection(c: GraphConnection | undefined): Promise<void> {
  if (c) await kvs.set(GRAPH_KEY, c);
  else await kvs.delete(GRAPH_KEY);
}

export async function getBitbucketToken(): Promise<string | undefined> {
  return kvs.getSecret<string>(BITBUCKET_SECRET);
}

export async function setBitbucketToken(token: string | undefined): Promise<void> {
  if (token && token.trim()) await kvs.setSecret(BITBUCKET_SECRET, token.trim());
  else await kvs.deleteSecret(BITBUCKET_SECRET);
}

/** Shared secret that guards the web triggers (Bitbucket webhook, assignable agent bridge). */
export async function getWebhookSecret(): Promise<string> {
  // Set with: forge variables set --encrypt DK_WEBHOOK_SECRET <value> (shared with the agent remote).
  if (process.env.DK_WEBHOOK_SECRET) return process.env.DK_WEBHOOK_SECRET;
  let s = await kvs.getSecret<string>(WEBHOOK_SECRET);
  if (!s) {
    s = randomBytes(24).toString('hex');
    await kvs.setSecret(WEBHOOK_SECRET, s);
  }
  return s;
}

export async function rotateWebhookSecret(): Promise<string> {
  await kvs.deleteSecret(WEBHOOK_SECRET);
  return getWebhookSecret();
}
