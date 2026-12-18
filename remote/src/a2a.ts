// A2A 1.0 (JSON-RPC 2.0) handler for the Decision Keeper rovo:agentConnector.
//
// Jira -> POST /api/a2a  (Authorization: Bearer <Forge Invocation Token>)
//   SendMessage: work item assigned / @mentioned / chat message
//   GetTask / CancelTask
// We verify the FIT, then forward the work item to the Decision Keeper Forge
// web trigger (DK_BRIDGE_URL, guarded by DK_BRIDGE_SECRET). All decision logic
// stays inside the Forge app; this service only speaks A2A.
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

export const JWKS_URL = 'https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json';

export interface Env {
  DK_APP_ID: string; // UUID or full ari:cloud:ecosystem::app/<uuid>
  DK_BRIDGE_URL: string;
  DK_BRIDGE_SECRET: string;
  DK_SKIP_FIT?: string; // "1" only for local tests
}

type Json = Record<string, unknown>;

interface Part {
  text?: string;
  data?: Json;
  kind?: string;
}

interface RpcRequest {
  jsonrpc: '2.0';
  id: string | number | null;
  method: string;
  params?: Json;
}

export type TaskState =
  | 'TASK_STATE_SUBMITTED'
  | 'TASK_STATE_WORKING'
  | 'TASK_STATE_INPUT_REQUIRED'
  | 'TASK_STATE_COMPLETED'
  | 'TASK_STATE_FAILED'
  | 'TASK_STATE_REJECTED'
  | 'TASK_STATE_CANCELED';

export interface Task {
  id: string;
  contextId: string;
  status: { state: TaskState; message: Json; timestamp: string };
}

// Tasks complete synchronously (well inside the 55 s sync window), so memory is
// enough to answer a follow-up GetTask from the same instance.
const tasks = new Map<string, Task>();

const uuid = () => crypto.randomUUID();

function agentMessage(text: string, taskId: string, contextId: string): Json {
  return { role: 'ROLE_AGENT', parts: [{ text }], messageId: uuid(), taskId, contextId };
}

function task(state: TaskState, text: string, contextId?: string): Task {
  const id = uuid();
  const ctx = contextId || uuid();
  const t: Task = { id, contextId: ctx, status: { state, message: agentMessage(text, id, ctx), timestamp: new Date().toISOString() } };
  tasks.set(id, t);
  if (tasks.size > 500) tasks.delete(tasks.keys().next().value as string);
  return t;
}

const ok = (id: RpcRequest['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const err = (id: RpcRequest['id'], code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });

// ------------------------------------------------------------------ FIT
let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

export function appAudience(appId: string): string {
  return appId.startsWith('ari:') ? appId : `ari:cloud:ecosystem::app/${appId}`;
}

export async function verifyFit(authorization: string | undefined, env: Env): Promise<JWTPayload> {
  if (env.DK_SKIP_FIT === '1') return {};
  const token = authorization?.replace(/^Bearer\s+/i, '');
  if (!token) throw new Error('missing Forge Invocation Token');
  jwks ||= createRemoteJWKSet(new URL(JWKS_URL));
  const { payload } = await jwtVerify(token, jwks, { audience: appAudience(env.DK_APP_ID), issuer: 'forge/invocation-token' });
  return payload;
}

// ------------------------------------------------------------------ message parsing
export interface Invocation {
  text: string;
  issueKey?: string;
  userAccountId?: string;
  invocationType?: string;
  commentBody?: string;
}

export function parseMessage(params: Json | undefined): Invocation {
  const message = (params?.message || {}) as { parts?: Part[] };
  const parts = message.parts || [];
  const text = parts.map((p) => p.text).filter(Boolean).join('\n');
  const data = (parts.find((p) => p.data)?.data || {}) as {
    userAccountId?: string;
    invocationType?: string;
    issue?: { id?: string; key?: string; fields?: { key?: string } };
    comment?: { body?: string };
  };
  let issueKey = data.issue?.fields?.key || data.issue?.key;
  // Chat messages have no data part: accept "review DK-12" style requests.
  if (!issueKey) issueKey = text.match(/\b([A-Z][A-Z0-9]{1,9}-\d+)\b/)?.[1];
  return {
    text,
    issueKey,
    userAccountId: data.userAccountId,
    invocationType: data.invocationType,
    commentBody: data.comment?.body,
  };
}

// ------------------------------------------------------------------ bridge
interface BridgeReply {
  state?: 'completed' | 'failed' | 'rejected' | 'input-required';
  markdown?: string;
}

const STATE: Record<string, TaskState> = {
  completed: 'TASK_STATE_COMPLETED',
  failed: 'TASK_STATE_FAILED',
  rejected: 'TASK_STATE_REJECTED',
  'input-required': 'TASK_STATE_INPUT_REQUIRED',
};

export async function callBridge(inv: Invocation, env: Env, cloudId: string | undefined, fetchImpl: typeof fetch = fetch): Promise<BridgeReply> {
  const res = await fetchImpl(env.DK_BRIDGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-dk-secret': env.DK_BRIDGE_SECRET },
    body: JSON.stringify({
      issueKey: inv.issueKey,
      userAccountId: inv.userAccountId,
      invocationType: inv.invocationType,
      text: inv.commentBody ? `${inv.commentBody}\n${inv.text}` : inv.text,
      cloudId,
    }),
    signal: AbortSignal.timeout(50_000),
  });
  const body = (await res.json().catch(() => ({}))) as BridgeReply;
  if (!res.ok && !body.markdown) return { state: 'failed', markdown: `Decision Keeper could not finish (HTTP ${res.status}).` };
  return body;
}

// ------------------------------------------------------------------ JSON-RPC
export async function handleRpc(req: RpcRequest, env: Env, fit: JWTPayload, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const method = req.method;
  if (method === 'SendMessage' || method === 'message/send') {
    const inv = parseMessage(req.params);
    const contextId = ((req.params?.message as Json | undefined)?.contextId as string | undefined) || undefined;
    const cloudId = ((fit as Json).context as Json | undefined)?.cloudId as string | undefined;
    try {
      const reply = await callBridge(inv, env, cloudId, fetchImpl);
      const t = task(STATE[reply.state || 'completed'] || 'TASK_STATE_COMPLETED', reply.markdown || 'Done.', contextId);
      return ok(req.id, { task: t });
    } catch (e) {
      const t = task('TASK_STATE_FAILED', `I couldn't reach Decision Keeper: ${(e as Error).message}`, contextId);
      return ok(req.id, { task: t });
    }
  }
  if (method === 'GetTask' || method === 'tasks/get') {
    const t = tasks.get(String(req.params?.id || ''));
    return t ? ok(req.id, t) : err(req.id, -32001, 'Task not found');
  }
  if (method === 'CancelTask' || method === 'tasks/cancel') {
    const t = tasks.get(String(req.params?.id || ''));
    if (!t) return err(req.id, -32001, 'Task not found');
    // Reviews finish synchronously, so they are already terminal.
    return err(req.id, -32002, 'Task is already complete and cannot be canceled');
  }
  return err(req.id, -32601, `Method not supported: ${method}`);
}

export const AGENT_CARD = {
  name: 'Decision Keeper Reviewer',
  description: "Checks Jira work items against your team's recorded decisions, comments with conflicts and related decisions, labels the item decision-checked, and hands it back when it conflicts.",
  version: '1.0.0',
  protocolVersion: '1.0',
  capabilities: { streaming: false, pushNotifications: false },
  defaultInputModes: ['text/plain', 'application/json'],
  defaultOutputModes: ['text/markdown'],
  skills: [
    { id: 'drift-review', name: 'Decision drift review', description: 'Review an assigned work item against past decisions.', tags: ['jira', 'decisions', 'drift'] },
    { id: 'ask-why', name: 'Ask why', description: 'Explain why the team made a past choice, with source links.', tags: ['decisions'] },
  ],
};

/** Framework-free entry: returns [status, body]. */
export async function handleHttp(method: string, path: string, headers: Record<string, string | undefined>, rawBody: string, env: Env, fetchImpl: typeof fetch = fetch): Promise<[number, unknown]> {
  if (method === 'GET' && (path.endsWith('/.well-known/agent-card.json') || headers['x-card'] === '1')) return [200, AGENT_CARD];
  if (method === 'GET') return [200, { ok: true, service: 'decision-keeper-agent-remote' }];
  if (method !== 'POST') return [405, { error: 'method not allowed' }];
  if (!env.DK_APP_ID || !env.DK_BRIDGE_URL || !env.DK_BRIDGE_SECRET) return [500, err(null, -32603, 'Remote is not configured: set DK_APP_ID, DK_BRIDGE_URL and DK_BRIDGE_SECRET')];
  let fit: JWTPayload;
  try {
    fit = await verifyFit(headers.authorization, env);
  } catch (e) {
    return [401, err(null, -32600, `Unauthorized: ${(e as Error).message}`)];
  }
  let req: RpcRequest;
  try {
    req = JSON.parse(rawBody) as RpcRequest;
  } catch {
    return [400, err(null, -32700, 'Parse error')];
  }
  return [200, await handleRpc(req, env, fit, fetchImpl)];
}
