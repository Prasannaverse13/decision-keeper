// Decision Store: Forge KVS custom entities with indexes, plus a keyword index
// (kw:<token> -> decision ids) so search works without any LLM call.
import { kvs, Sort, WhereConditions } from '@forge/kvs';
import type { AlertState, Decision, DecisionStatus, DriftAlert, SourceProduct } from './types';
import { decisionTokens, hash, relevance, tokenize, uniq } from './text';

const DECISION = 'decision';
const ALERT = 'drift-alert';
const PAGE = 100;
const MAX_ROWS = 2000;

type Row = Record<string, unknown>;

/** Custom entities reject empty strings; drop them (and undefined) before writing. */
function clean(obj: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string' && !v.trim()) continue;
    out[k] = v;
  }
  return out;
}

function toDecisionRow(d: Decision): Row {
  return clean({
    ...d,
    primaryTag: d.tags[0] || 'general',
    product: d.source.product,
    sourceId: `${d.source.product}:${d.source.id}`,
  });
}

function fromDecisionRow(r: Row): Decision {
  const d = r as unknown as Decision;
  return {
    ...d,
    summary: d.summary || '',
    rationale: d.rationale || '',
    alternatives: d.alternatives || [],
    tags: d.tags || [],
    decidedBy: d.decidedBy || [],
    linkedWork: d.linkedWork || [],
    source: { ...(d.source || { product: 'manual', id: 'manual' }), excerpt: d.source?.excerpt || '', url: d.source?.url || '' },
  };
}

function toAlertRow(a: DriftAlert): Row {
  return clean({
    ...a,
    targetId: `${a.target.product}:${a.target.id}`,
    pairKey: pairKey(a.decisionId, a.target.product, a.target.id),
  });
}

export function pairKey(decisionId: string, product: string, targetId: string): string {
  return `${decisionId}|${product}:${targetId}`;
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

export async function getDecision(id: string): Promise<Decision | undefined> {
  const r = await kvs.entity<Row>(DECISION).get(id);
  return r ? fromDecisionRow(r) : undefined;
}

export async function saveDecision(d: Decision, previous?: Decision): Promise<Decision> {
  const next = { ...d, updatedAt: new Date().toISOString() };
  await kvs.entity<Row>(DECISION).set(d.id, toDecisionRow(next));
  await updateKeywordIndex(next, previous);
  return next;
}

export async function deleteDecision(id: string): Promise<void> {
  const prev = await getDecision(id);
  await kvs.entity<Row>(DECISION).delete(id);
  if (prev) await updateKeywordIndex(undefined, prev);
}

async function pageAll(build: (cursor?: string) => Promise<{ results: Array<{ value: Row }>; nextCursor?: string }>): Promise<Row[]> {
  const rows: Row[] = [];
  let cursor: string | undefined;
  do {
    const res = await build(cursor);
    rows.push(...res.results.map((x) => x.value));
    cursor = res.nextCursor;
  } while (cursor && rows.length < MAX_ROWS);
  return rows;
}

/** All decisions, newest decision date first. */
export async function listAllDecisions(): Promise<Decision[]> {
  const rows = await pageAll((cursor) => {
    let q = kvs.entity<Row>(DECISION).query().index('by-decided').sort(Sort.DESC).limit(PAGE);
    if (cursor) q = q.cursor(cursor);
    return q.getMany();
  });
  return rows.map(fromDecisionRow);
}

export async function listByStatus(status: DecisionStatus, limit = PAGE): Promise<Decision[]> {
  const res = await kvs.entity<Row>(DECISION).query().index('by-status', { partition: [status] }).sort(Sort.DESC).limit(limit).getMany();
  return res.results.map((x) => fromDecisionRow(x.value));
}

export async function listByProduct(product: SourceProduct, limit = PAGE): Promise<Decision[]> {
  const res = await kvs.entity<Row>(DECISION).query().index('by-product', { partition: [product] }).sort(Sort.DESC).limit(limit).getMany();
  return res.results.map((x) => fromDecisionRow(x.value));
}

export async function listByTag(tag: string, limit = PAGE): Promise<Decision[]> {
  const res = await kvs.entity<Row>(DECISION).query().index('by-tag', { partition: [tag] }).sort(Sort.DESC).limit(limit).getMany();
  return res.results.map((x) => fromDecisionRow(x.value));
}

export async function listBySource(product: SourceProduct, sourceId: string): Promise<Decision[]> {
  const res = await kvs.entity<Row>(DECISION).query().index('by-source', { partition: [`${product}:${sourceId}`] }).limit(PAGE).getMany();
  return res.results.map((x) => fromDecisionRow(x.value));
}

export async function listDecidedSince(isoDate: string): Promise<Decision[]> {
  const res = await kvs
    .entity<Row>(DECISION)
    .query()
    .index('by-decided')
    .where(WhereConditions.greaterThan(isoDate))
    .sort(Sort.DESC)
    .limit(PAGE)
    .getMany();
  return res.results.map((x) => fromDecisionRow(x.value));
}

// ---------------------------------------------------------------------------
// Keyword index
// ---------------------------------------------------------------------------

function kwKey(token: string): string {
  const safe = token.replace(/[^a-zA-Z0-9:._-]/g, '_').slice(0, 80);
  return `kw:${safe || hash(token)}`;
}

async function updateKeywordIndex(next?: Decision, prev?: Decision): Promise<void> {
  const nextT = new Set(next ? decisionTokens(next).slice(0, 60) : []);
  const prevT = new Set(prev ? decisionTokens(prev).slice(0, 60) : []);
  const id = (next || prev)!.id;
  const toAdd = [...nextT].filter((t) => !prevT.has(t));
  const toRemove = [...prevT].filter((t) => !nextT.has(t));
  const touched = uniq([...toAdd, ...toRemove]);
  // Small, bounded fan-out: decisions carry at most 60 indexed tokens.
  for (let i = 0; i < touched.length; i += 20) {
    const chunk = touched.slice(i, i + 20);
    const current = await Promise.all(chunk.map((t) => kvs.get<string[]>(kwKey(t))));
    await Promise.all(
      chunk.map((t, j) => {
        const ids = new Set(current[j] || []);
        if (toAdd.includes(t)) ids.add(id);
        if (toRemove.includes(t)) ids.delete(id);
        return ids.size ? kvs.set(kwKey(t), [...ids].slice(-500)) : kvs.delete(kwKey(t));
      }),
    );
  }
}

/** Keyword search: index lookup -> load hits -> rank with the same relevance function the drift checker uses. */
export async function searchDecisions(query: string, opts: { limit?: number; status?: DecisionStatus; tag?: string } = {}): Promise<Array<{ decision: Decision; score: number }>> {
  const tokens = uniq(tokenize(query)).slice(0, 12);
  const limit = opts.limit ?? 5;
  let pool: Decision[] = [];
  if (tokens.length) {
    const lists = await Promise.all(tokens.map((t) => kvs.get<string[]>(kwKey(t))));
    const counts = new Map<string, number>();
    lists.forEach((ids) => (ids || []).forEach((id) => counts.set(id, (counts.get(id) || 0) + 1)));
    const ids = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([id]) => id);
    pool = (await Promise.all(ids.map(getDecision))).filter((d): d is Decision => Boolean(d));
  }
  // Index miss (or a vague question like "what did we decide?"): fall back to a scan of recent decisions.
  if (pool.length < limit) {
    const recent = await listAllDecisions();
    const have = new Set(pool.map((d) => d.id));
    pool.push(...recent.filter((d) => !have.has(d.id)).slice(0, 200));
  }
  return pool
    .filter((d) => (!opts.status || d.status === opts.status) && (!opts.tag || d.tags.includes(opts.tag)))
    .map((decision) => ({ decision, score: tokens.length ? relevance(tokens, decision) : 0.1 }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.decision.decidedAt.localeCompare(a.decision.decidedAt))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Drift alerts
// ---------------------------------------------------------------------------

export async function getAlert(id: string): Promise<DriftAlert | undefined> {
  return (await kvs.entity<Row>(ALERT).get(id)) as unknown as DriftAlert | undefined;
}

export async function findAlertByPair(decisionId: string, product: string, targetId: string): Promise<DriftAlert | undefined> {
  const res = await kvs.entity<Row>(ALERT).query().index('by-pair', { partition: [pairKey(decisionId, product, targetId)] }).limit(1).getMany();
  return res.results[0]?.value as unknown as DriftAlert | undefined;
}

export async function saveAlert(a: DriftAlert): Promise<DriftAlert> {
  const next = { ...a, updatedAt: new Date().toISOString() };
  await kvs.entity<Row>(ALERT).set(a.id, toAlertRow(next));
  return next;
}

export async function listAlertsForTarget(product: string, targetId: string): Promise<DriftAlert[]> {
  const res = await kvs.entity<Row>(ALERT).query().index('by-target', { partition: [`${product}:${targetId}`] }).sort(Sort.DESC).limit(PAGE).getMany();
  return res.results.map((x) => x.value as unknown as DriftAlert);
}

export async function listAlertsByState(state: AlertState, limit = PAGE): Promise<DriftAlert[]> {
  const res = await kvs.entity<Row>(ALERT).query().index('by-state', { partition: [state] }).sort(Sort.DESC).limit(limit).getMany();
  return res.results.map((x) => x.value as unknown as DriftAlert);
}

export async function listAlertsForDecision(decisionId: string): Promise<DriftAlert[]> {
  const res = await kvs.entity<Row>(ALERT).query().index('by-decision', { partition: [decisionId] }).sort(Sort.DESC).limit(PAGE).getMany();
  return res.results.map((x) => x.value as unknown as DriftAlert);
}

// ---------------------------------------------------------------------------
// Processing markers (never re-extract the same content version)
// ---------------------------------------------------------------------------

export async function alreadyProcessed(marker: string): Promise<boolean> {
  return Boolean(await kvs.get<number>(`seen:${hash(marker)}`));
}

export async function markProcessed(marker: string): Promise<void> {
  await kvs.set(`seen:${hash(marker)}`, Date.now());
}
