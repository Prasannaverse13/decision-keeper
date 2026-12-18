import api, { route } from '@forge/api';
import { adfToText } from '../text';
import { rememberSite } from '../config';
import type { WorkItem } from '../types';

export interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    labels?: string[];
    components?: Array<{ name: string }>;
    project?: { key: string; id: string; name?: string };
    reporter?: { accountId: string; displayName?: string };
    assignee?: { accountId: string; displayName?: string } | null;
    creator?: { accountId: string };
    status?: { name: string };
    created?: string;
    updated?: string;
    issuelinks?: Array<{ outwardIssue?: { key: string }; inwardIssue?: { key: string } }>;
  };
}

export interface JiraComment {
  id: string;
  body: unknown;
  author?: { accountId: string; displayName?: string; accountType?: string };
  created?: string;
  updated?: string;
}

const FIELDS = 'summary,description,labels,components,project,reporter,assignee,creator,status,created,updated,issuelinks';

async function json<T>(res: { ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> }, what: string): Promise<T> {
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Jira ${what} failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

let cachedBase: string | undefined;

export async function jiraBaseUrl(): Promise<string> {
  if (cachedBase) return cachedBase;
  try {
    const info = await json<{ baseUrl: string }>(await api.asApp().requestJira(route`/rest/api/3/serverInfo`), 'serverInfo');
    cachedBase = info.baseUrl.replace(/\/$/, '');
    await rememberSite({ baseUrl: cachedBase });
  } catch (e) {
    console.warn('[decision-keeper] could not read Jira serverInfo', (e as Error).message);
    cachedBase = '';
  }
  return cachedBase;
}

export async function issueUrl(key: string): Promise<string> {
  return `${await jiraBaseUrl()}/browse/${key}`;
}

export async function getIssue(key: string): Promise<JiraIssue> {
  return json<JiraIssue>(await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=${FIELDS}`), `get issue ${key}`);
}

export async function issueToWork(issue: JiraIssue): Promise<WorkItem> {
  const f = issue.fields;
  return {
    product: 'jira',
    id: issue.key,
    numericId: issue.id,
    url: await issueUrl(issue.key),
    title: f.summary || issue.key,
    description: adfToText(f.description).trim(),
    projectKey: f.project?.key,
    components: (f.components || []).map((c) => c.name),
    people: [f.reporter?.accountId, f.assignee?.accountId, f.creator?.accountId].filter((x): x is string => Boolean(x)),
  };
}

export async function getComments(key: string, max = 50): Promise<JiraComment[]> {
  const res = await json<{ comments: JiraComment[] }>(
    await api.asApp().requestJira(route`/rest/api/3/issue/${key}/comment?maxResults=${String(max)}&orderBy=-created`),
    `comments ${key}`,
  );
  return res.comments || [];
}

export async function getComment(key: string, commentId: string): Promise<JiraComment> {
  return json<JiraComment>(await api.asApp().requestJira(route`/rest/api/3/issue/${key}/comment/${commentId}`), `comment ${commentId}`);
}

export async function postComment(key: string, adf: unknown): Promise<string> {
  const res = await json<{ id: string }>(
    await api.asApp().requestJira(route`/rest/api/3/issue/${key}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ body: adf }),
    }),
    `post comment ${key}`,
  );
  return res.id;
}

export async function addLabel(key: string, label: string): Promise<void> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?notifyUsers=false`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ update: { labels: [{ add: label }] } }),
  });
  if (!res.ok) throw new Error(`Jira add label failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

export async function assignIssue(key: string, accountId: string | null): Promise<void> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/assignee`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId }),
  });
  if (!res.ok) throw new Error(`Jira assign failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

/** JQL search. /search/jql pages with nextPageToken and may return fewer than maxResults per page. */
export async function searchIssues(jql: string, max = 50): Promise<JiraIssue[]> {
  const out: JiraIssue[] = [];
  let nextPageToken: string | undefined;
  for (let page = 0; page < 10 && out.length < max; page++) {
    const res = await json<{ issues: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(
      await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ jql, maxResults: Math.min(100, max - out.length), fields: FIELDS.split(','), ...(nextPageToken ? { nextPageToken } : {}) }),
      }),
      'search',
    );
    out.push(...(res.issues || []));
    nextPageToken = res.nextPageToken;
    if (!nextPageToken || res.isLast) break;
  }
  return out.slice(0, max);
}

/** Does this user have Browse permission on the issue? Used before the agent acts for a user. */
// Is the user allowed to browse the issue? The bulk /permissions/check endpoint is
// limited to Jira admins and Connect apps, so ask the user-search endpoints for
// exactly this account (two documented endpoints, first that answers wins).
export async function userCanBrowse(accountId: string, issueKey: string): Promise<boolean> {
  const attempts = [
    route`/rest/api/3/user/permission/search?permissions=BROWSE_PROJECTS&issueKey=${issueKey}&accountId=${accountId}&maxResults=1`,
    route`/rest/api/3/user/viewissue/search?issueKey=${issueKey}&accountId=${accountId}&maxResults=1`,
  ];
  for (const r of attempts) {
    const res = await api.asApp().requestJira(r, { headers: { Accept: 'application/json' } });
    if (res.ok) {
      const users = (await res.json()) as Array<{ accountId: string }>;
      return users.some((u) => u.accountId === accountId);
    }
    console.warn(`[decision-keeper] browse check ${r.value.split('?')[0]} -> ${res.status}: ${(await res.text()).slice(0, 160)}`);
  }
  return false;
}

export function isOwnComment(c: JiraComment): boolean {
  return c.author?.accountType === 'app' || /Decision Keeper/.test(adfToText(c.body).slice(0, 200));
}
