// Teamwork Graph integration.
// WRITE: every Decision becomes an `atlassian:document` object pushed through
// our `graph:connector` module (@forge/teamwork-graph). People who decided
// become owners; linked Jira work items become issueIdOrKeys associations
// (Teamwork Graph creates the "Jira work item associated with a document" link).
// READ: curated Teamwork Graph queries (no Cypher registration needed) give
// related work for drift checks and owners/contributors for "why" answers.
import api from '@forge/api';
import { graph, types } from '@forge/teamwork-graph';
import { getGraphConnection, getSite } from './config';
import type { Decision, GraphContext, WorkItem } from './types';
import { truncate, uniq } from './text';

export const DOCUMENT_TYPE = 'atlassian:document';

export interface GraphSyncResult {
  synced: boolean;
  graphId?: string;
  relationships?: number;
  reason?: string;
}

function jiraKeysOf(d: Decision): string[] {
  const keys = d.linkedWork.filter((w) => w.product === 'jira').map((w) => w.id);
  if (d.source.product === 'jira') keys.push(d.source.id.split('/')[0]);
  return uniq(keys.filter((k) => /^[A-Z][A-Z0-9]+-\d+$/.test(k)));
}

export function toGraphDocument(d: Decision, decisionLogUrl?: string): types.DocumentObject {
  const now = new Date().toISOString();
  const keys = jiraKeysOf(d);
  const body = [
    `Decision: ${d.title}`,
    `Status: ${d.status}`,
    d.summary && `Summary: ${d.summary}`,
    d.rationale && `Why: ${d.rationale}`,
    d.alternatives.length ? `Rejected options: ${d.alternatives.join(', ')}` : '',
    `Source (${d.source.product}): ${d.source.url}`,
    d.source.excerpt && `Quote: "${d.source.excerpt}"`,
    d.supersedes ? `Supersedes decision ${d.supersedes}` : '',
    d.supersededBy ? `Superseded by decision ${d.supersededBy}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const owners = d.decidedBy.map((accountId) => ({ accountId, externalId: accountId }));
  const doc: types.DocumentObject = {
    schemaVersion: '1.0',
    id: d.id,
    updateSequenceNumber: Date.parse(d.updatedAt) || Date.now(),
    displayName: truncate(`Decision: ${d.title}`, 250),
    description: truncate(d.summary || d.rationale || d.title, 900),
    url: d.source.url || decisionLogUrl || '',
    createdAt: d.createdAt,
    lastUpdatedAt: d.updatedAt || now,
    permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
    'atlassian:document': {
      type: { category: 'DOCUMENT', mimeType: 'text/plain' },
      content: { mimeType: 'text/plain', text: body },
      labels: uniq(['decision', `status-${d.status}`, ...d.tags]).slice(0, 10),
    },
  };
  if (owners.length) {
    doc.owners = owners;
    doc.createdBy = owners[0];
  }
  if (keys.length) doc.associations = { lastUpdatedAt: now, set: [{ associationType: 'issueIdOrKeys', values: keys }] };
  return doc;
}

export async function syncDecision(d: Decision): Promise<GraphSyncResult> {
  const conn = await getGraphConnection();
  if (!conn) return { synced: false, reason: 'Teamwork Graph connector is not connected yet (Atlassian Administration > Connected apps > Decision Keeper > Connections).' };
  try {
    const res = await graph.setObjects({ objects: [toGraphDocument(d)], connectionId: conn.connectionId });
    if (!res.success) return { synced: false, reason: `setObjects failed: ${res.error}` };
    // Links to Jira work go through the documented issueIdOrKeys association on the
    // object ("Jira work item associated with a document"); the live service rejects
    // the external-document-works-on-jira-work-item relationship type.
    const relationships = jiraKeysOf(d).length;
    return { synced: true, graphId: `${DOCUMENT_TYPE}/${d.id}`, relationships };
  } catch (e) {
    console.warn('[decision-keeper] Teamwork Graph write failed', (e as Error).message);
    return { synced: false, reason: (e as Error).message };
  }
}

export async function removeDecisionFromGraph(id: string): Promise<void> {
  const conn = await getGraphConnection();
  if (!conn) return;
  try {
    await graph.deleteObjectsByExternalId({ objectType: DOCUMENT_TYPE, externalIds: [id], connectionId: conn.connectionId });
  } catch (e) {
    console.warn('[decision-keeper] graph delete failed', (e as Error).message);
  }
}

/** Read our decision object back from the graph (proves the write landed and shows its graph state). */
export async function getGraphDecision(id: string): Promise<{ found: boolean; object?: unknown; indexStatus?: string; reason?: string }> {
  const conn = await getGraphConnection();
  if (!conn) return { found: false, reason: 'Teamwork Graph connector not connected' };
  try {
    const [obj, idx] = await Promise.all([
      graph.getObjectByExternalId({ objectType: DOCUMENT_TYPE, externalId: id, connectionId: conn.connectionId }),
      graph.getObjectIndexStatusByExternalId({ objectType: DOCUMENT_TYPE, externalId: id, connectionId: conn.connectionId }).catch(() => undefined),
    ]);
    return { found: obj.success && Boolean(obj.object), object: obj.object, indexStatus: idx && idx.success ? idx.status : undefined, reason: obj.error };
  } catch (e) {
    return { found: false, reason: (e as Error).message };
  }
}

// ---------------------------------------------------------------------------
// Reads through curated Teamwork Graph queries
// ---------------------------------------------------------------------------

async function cloudId(): Promise<string | undefined> {
  return (await getSite()).cloudId;
}

export function issueAri(cloud: string, issueId: string): string {
  return `ari:cloud:jira:${cloud}:issue/${issueId}`;
}

export function pageAri(cloud: string, pageId: string): string {
  return `ari:cloud:confluence:${cloud}:page/${pageId}`;
}

export function userAri(accountId: string): string {
  return `ari:cloud:identity::user/${accountId}`;
}

type Edge = { node?: { __typename?: string; id?: string; title?: string; displayName?: string } };

// Graph reads run as the signed-in user (requestTeamworkGraph is asUser-only), so
// they only happen in user-initiated calls: UI resolvers, Rovo actions, MCP tools.
// Background jobs pass no user and skip the read (impersonation needs extra scopes).
async function twg(query: string, variables: Record<string, unknown>, asAccountId?: string): Promise<Edge[] | undefined> {
  if (!asAccountId) return undefined;
  try {
    const client = api.asUser();
    const res = await client.requestTeamworkGraph(query, variables);
    const body = (await res.json()) as { data?: Record<string, { edges?: Edge[] }>; errors?: Array<{ message: string }> };
    if (body.errors?.length) {
      console.warn('[decision-keeper] Teamwork Graph query errors', body.errors.map((e) => e.message).join('; '));
    }
    const first = body.data ? Object.values(body.data)[0] : undefined;
    return first?.edges || [];
  } catch (e) {
    // No user in context (scheduled triggers) or scopes not yet granted.
    console.warn('[decision-keeper] Teamwork Graph read unavailable', (e as Error).message);
    return undefined;
  }
}

const Q_HIERARCHY = `query decisionKeeper_related($id: ID!) {
  jiraWorkItemHierarchy(id: $id, kinds: [PARENT, CHILD, LINKED, BLOCKS, BLOCKED_BY], first: 25) {
    edges { node { __typename ... on JiraWorkItem { id title } } }
  }
}`;

const Q_PRS = `query decisionKeeper_prs($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
    edges { node { __typename ... on ExternalPullRequest { id title } } }
  }
}`;

const Q_PAGE_OWNERS = `query decisionKeeper_owners($id: ID!) {
  confluencePageOwners(id: $id, first: 10) {
    edges { node { __typename ... on AtlassianUser { id } } }
  }
}`;

const Q_PAGE_CONTRIBUTORS = `query decisionKeeper_contributors($id: ID!) {
  confluencePageContributors(id: $id, first: 10) {
    edges { node { __typename ... on AtlassianUser { id } } }
  }
}`;

const Q_USER_WORK = `query decisionKeeper_userWork($userId: ID!) {
  atlassianUserWorkItems(userId: $userId, roles: [ASSIGNED, CREATED, UPDATED], since: "P30D", first: 25) {
    edges { node { __typename ... on JiraWorkItem { id title } } }
  }
}`;

function idTail(ari?: string): string {
  return (ari || '').split('/').pop() || '';
}

/** Graph context for a work item: linked work items, linked PRs, people. */
export async function workContext(work: WorkItem, asAccountId?: string): Promise<GraphContext> {
  const cloud = await cloudId();
  if (!cloud || work.product !== 'jira' || !work.numericId) {
    return { available: false, relatedWork: [], people: (work.people || []).map((id) => ({ id })), note: cloud ? 'Graph lookups cover Jira work items' : 'Cloud id not known yet' };
  }
  const id = issueAri(cloud, work.numericId);
  const [linked, prs] = await Promise.all([twg(Q_HIERARCHY, { id }, asAccountId), twg(Q_PRS, { id }, asAccountId)]);
  if (linked === undefined && prs === undefined) {
    return { available: false, relatedWork: [], people: (work.people || []).map((p) => ({ id: p })), note: asAccountId ? 'Teamwork Graph not reachable' : 'Graph context is added for user-initiated checks' };
  }
  const relatedWork = [...(linked || []), ...(prs || [])]
    .map((e) => e.node)
    .filter((n): n is NonNullable<Edge['node']> => Boolean(n?.id))
    .map((n) => ({ id: n.id!, title: n.title || idTail(n.id), type: n.__typename || 'Object' }));
  return { available: true, relatedWork, people: uniq(work.people || []).map((p) => ({ id: p })) };
}

/** Graph context for a decision: page owners/contributors and recent work of the people who decided. */
export async function decisionContext(d: Decision, asAccountId?: string): Promise<GraphContext> {
  const cloud = await cloudId();
  const people = new Map<string, { id: string }>();
  d.decidedBy.forEach((id) => people.set(id, { id }));
  const relatedWork: GraphContext['relatedWork'] = [];
  let available = false;
  if (cloud && d.source.product === 'confluence') {
    const id = pageAri(cloud, d.source.id);
    const [owners, contributors] = await Promise.all([twg(Q_PAGE_OWNERS, { id }, asAccountId), twg(Q_PAGE_CONTRIBUTORS, { id }, asAccountId)]);
    if (owners || contributors) available = true;
    [...(owners || []), ...(contributors || [])].forEach((e) => {
      const acc = idTail(e.node?.id);
      if (acc) people.set(acc, { id: acc });
    });
  }
  const firstPerson = d.decidedBy[0];
  if (firstPerson) {
    const work = await twg(Q_USER_WORK, { userId: userAri(firstPerson) }, asAccountId);
    if (work) {
      available = true;
      work.slice(0, 5).forEach((e) => e.node?.id && relatedWork.push({ id: e.node.id, title: e.node.title || idTail(e.node.id), type: e.node.__typename || 'JiraWorkItem' }));
    }
  }
  return { available, relatedWork, people: [...people.values()].slice(0, 10) };
}
