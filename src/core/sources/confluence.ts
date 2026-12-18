import api, { route } from '@forge/api';
import { htmlToText } from '../text';
import { rememberSite } from '../config';

export interface ConfluencePage {
  id: string;
  title: string;
  spaceId?: string;
  spaceKey?: string;
  authorId?: string;
  version?: number;
  createdAt?: string;
  url: string;
  text: string;
}

interface V2Page {
  id: string;
  title: string;
  spaceId?: string;
  authorId?: string;
  createdAt?: string;
  version?: { number: number; createdAt?: string; authorId?: string };
  body?: { storage?: { value: string } };
  _links?: { webui?: string; base?: string };
}

async function json<T>(res: { ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> }, what: string): Promise<T> {
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Confluence ${what} failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

let base: string | undefined;

async function wikiBase(links?: { base?: string }): Promise<string> {
  if (links?.base) {
    base = links.base.replace(/\/$/, '');
    await rememberSite({ baseUrl: base.replace(/\/wiki$/, '') });
  }
  return base || '';
}

export async function getPage(pageId: string): Promise<ConfluencePage> {
  const p = await json<V2Page>(await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`), `get page ${pageId}`);
  const b = await wikiBase(p._links);
  return {
    id: p.id,
    title: p.title,
    spaceId: p.spaceId,
    authorId: p.version?.authorId || p.authorId,
    version: p.version?.number,
    createdAt: p.version?.createdAt || p.createdAt,
    url: p._links?.webui ? `${b}${p._links.webui}` : `${b}/pages/viewpage.action?pageId=${p.id}`,
    text: htmlToText(p.body?.storage?.value || ''),
  };
}

export interface PageComment {
  id: string;
  text: string;
  authorId?: string;
  createdAt?: string;
}

export async function getPageComments(pageId: string): Promise<PageComment[]> {
  try {
    const res = await json<{ results: Array<{ id: string; body?: { storage?: { value: string } }; version?: { authorId?: string; createdAt?: string } }> }>(
      await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/footer-comments?body-format=storage&limit=50`),
      `comments ${pageId}`,
    );
    return (res.results || []).map((c) => ({ id: c.id, text: htmlToText(c.body?.storage?.value || ''), authorId: c.version?.authorId, createdAt: c.version?.createdAt }));
  } catch (e) {
    console.warn('[decision-keeper] page comments unavailable', (e as Error).message);
    return [];
  }
}

/** Recently modified pages via CQL, optionally limited to space keys. */
export async function recentPages(days: number, spaces: string[], max = 50): Promise<Array<{ id: string; title: string }>> {
  const spaceClause = spaces.length ? ` and space in (${spaces.map((s) => `"${s.replace(/"/g, '')}"`).join(',')})` : '';
  const cql = `type = page and lastmodified >= now("-${Math.max(1, Math.round(days))}d")${spaceClause} order by lastmodified desc`;
  const res = await json<{ results: Array<{ content?: { id: string; title: string }; id?: string; title?: string }>; _links?: { base?: string } }>(
    await api.asApp().requestConfluence(route`/wiki/rest/api/search?cql=${cql}&limit=${String(max)}`),
    'search',
  );
  await wikiBase(res._links);
  return (res.results || [])
    .map((r) => ({ id: r.content?.id || r.id || '', title: r.content?.title || r.title || '' }))
    .filter((r) => r.id);
}

export async function spaceKeyForId(spaceId?: string): Promise<string | undefined> {
  if (!spaceId) return undefined;
  try {
    const s = await json<{ key: string }>(await api.asApp().requestConfluence(route`/wiki/api/v2/spaces/${spaceId}`), 'space');
    return s.key;
  } catch {
    return undefined;
  }
}
