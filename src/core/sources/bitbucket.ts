// Bitbucket Cloud source. Forge multi-app compatibility covers Jira + Confluence
// only (Dec 2026), so Bitbucket is reached through its REST API with a
// workspace/repository access token the admin stores in Settings (Forge secret
// storage). Real-time events arrive through a Bitbucket webhook that calls the
// `bitbucket-webhook` Forge web trigger.
import { fetch } from '@forge/api';
import { getBitbucketToken, getSettings } from '../config';
import type { WorkItem } from '../types';

const API = 'https://api.bitbucket.org/2.0';

export interface BitbucketPR {
  id: number;
  title: string;
  description?: string;
  state?: string;
  author?: { display_name?: string; account_id?: string; uuid?: string };
  created_on?: string;
  updated_on?: string;
  source?: { branch?: { name?: string } };
  destination?: { repository?: { full_name?: string; name?: string } };
  links?: { html?: { href?: string } };
}

export interface BitbucketComment {
  id: number;
  content?: { raw?: string };
  user?: { display_name?: string; account_id?: string; type?: string };
  created_on?: string;
  deleted?: boolean;
}

export class BitbucketNotConfigured extends Error {
  constructor() {
    super('Bitbucket is not connected. Add a workspace access token in Decision Keeper settings.');
  }
}

async function call<T>(path: string, init: { method?: string; body?: string } = {}): Promise<T> {
  const token = await getBitbucketToken();
  if (!token) throw new BitbucketNotConfigured();
  const res = await fetch(`${API}${path}`, {
    method: init.method || 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body,
  });
  if (!res.ok) throw new Error(`Bitbucket ${init.method || 'GET'} ${path} failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

export async function bitbucketTarget(): Promise<{ workspace: string; repos: string[] }> {
  const s = await getSettings();
  return s.bitbucket;
}

export function prKey(repo: string, id: number | string): string {
  return `${repo}#${id}`;
}

export function parsePrKey(key: string): { repo: string; id: number } | undefined {
  const m = key.match(/^([\w.-]+)#(\d+)$/);
  return m ? { repo: m[1], id: Number(m[2]) } : undefined;
}

export async function listOpenPRs(workspace: string, repo: string, max = 20): Promise<BitbucketPR[]> {
  const res = await call<{ values: BitbucketPR[] }>(`/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}/pullrequests?state=OPEN&pagelen=${max}`);
  return res.values || [];
}

export async function getPR(workspace: string, repo: string, id: number): Promise<BitbucketPR> {
  return call<BitbucketPR>(`/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}/pullrequests/${id}`);
}

export async function getPRComments(workspace: string, repo: string, id: number): Promise<BitbucketComment[]> {
  const res = await call<{ values: BitbucketComment[] }>(`/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}/pullrequests/${id}/comments?pagelen=50`);
  return (res.values || []).filter((c) => !c.deleted);
}

export async function getChangedFiles(workspace: string, repo: string, id: number): Promise<string[]> {
  try {
    const res = await call<{ values: Array<{ new?: { path?: string }; old?: { path?: string } }> }>(
      `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}/pullrequests/${id}/diffstat?pagelen=100`,
    );
    return (res.values || []).map((v) => v.new?.path || v.old?.path || '').filter(Boolean);
  } catch (e) {
    console.warn('[decision-keeper] diffstat unavailable', (e as Error).message);
    return [];
  }
}

export async function postPRComment(workspace: string, repo: string, id: number, markdown: string): Promise<number> {
  const res = await call<{ id: number }>(`/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}/pullrequests/${id}/comments`, {
    method: 'POST',
    body: JSON.stringify({ content: { raw: markdown } }),
  });
  return res.id;
}

export async function prToWork(workspace: string, repo: string, pr: BitbucketPR): Promise<WorkItem> {
  return {
    product: 'bitbucket',
    id: prKey(repo, pr.id),
    url: pr.links?.html?.href || `https://bitbucket.org/${workspace}/${repo}/pull-requests/${pr.id}`,
    title: pr.title,
    description: pr.description || '',
    changedFiles: await getChangedFiles(workspace, repo, pr.id),
  };
}

export function isOwnBitbucketComment(c: BitbucketComment): boolean {
  return /Decision Keeper/.test(c.content?.raw?.slice(0, 200) || '');
}

/** Jira keys mentioned in a PR title/branch/description, e.g. DK-12. */
export function jiraKeysIn(...texts: Array<string | undefined>): string[] {
  const keys = new Set<string>();
  for (const t of texts) for (const m of (t || '').matchAll(/\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g)) keys.add(m[1]);
  return [...keys];
}
