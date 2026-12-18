import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp, parseMessage, appAudience, type Env } from '../src/a2a.ts';

const env: Env = { DK_APP_ID: 'abc', DK_BRIDGE_URL: 'https://bridge.example/wt', DK_BRIDGE_SECRET: 's3cret', DK_SKIP_FIT: '1' };

const assignment = {
  jsonrpc: '2.0',
  id: 'r1',
  method: 'SendMessage',
  params: {
    message: {
      role: 'ROLE_USER',
      messageId: 'm1',
      parts: [
        { text: 'You have been assigned to a work item "Add MongoDB cache for sessions".' },
        { data: { userAccountId: 'u1', agentAccountId: 'a1', invocationType: 'ISSUE_ASSIGNMENT', issue: { id: '10001', fields: { key: 'DK-1', summary: 'Add MongoDB cache', description: '' } } } },
      ],
    },
  },
};

test('parses the A2A assignment payload', () => {
  const inv = parseMessage(assignment.params as never);
  assert.equal(inv.issueKey, 'DK-1');
  assert.equal(inv.userAccountId, 'u1');
  assert.equal(inv.invocationType, 'ISSUE_ASSIGNMENT');
});

test('chat text can name a work item', () => {
  assert.equal(parseMessage({ message: { parts: [{ text: 'please review WEB-42' }] } } as never).issueKey, 'WEB-42');
});

test('audience is the app ARI', () => {
  assert.equal(appAudience('abc'), 'ari:cloud:ecosystem::app/abc');
  assert.equal(appAudience('ari:cloud:ecosystem::app/abc'), 'ari:cloud:ecosystem::app/abc');
});

test('SendMessage forwards to the bridge and returns a completed task; GetTask finds it', async () => {
  let sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
  const fakeFetch = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
    sent = { url, headers: init.headers, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ state: 'completed', markdown: '## Decision Keeper review: DK-1' }), { status: 200 });
  }) as unknown as typeof fetch;
  const [status, body] = await handleHttp('POST', '/api/a2a', {}, JSON.stringify(assignment), env, fakeFetch);
  assert.equal(status, 200);
  assert.equal(sent?.headers['x-dk-secret'], 's3cret');
  assert.equal(sent?.body.issueKey, 'DK-1');
  const task = (body as { result: { task: { id: string; status: { state: string; message: { parts: Array<{ text: string }> } } } } }).result.task;
  assert.equal(task.status.state, 'TASK_STATE_COMPLETED');
  assert.match(task.status.message.parts[0].text, /DK-1/);
  const [, got] = await handleHttp('POST', '/api/a2a', {}, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'GetTask', params: { id: task.id } }), env, fakeFetch);
  assert.equal((got as { result: { id: string } }).result.id, task.id);
});

test('bridge rejection maps to TASK_STATE_REJECTED', async () => {
  const fakeFetch = (async () => new Response(JSON.stringify({ state: 'rejected', markdown: 'You do not have permission to view DK-1.' }), { status: 403 })) as unknown as typeof fetch;
  const [, body] = await handleHttp('POST', '/api/a2a', {}, JSON.stringify(assignment), env, fakeFetch);
  assert.equal((body as { result: { task: { status: { state: string } } } }).result.task.status.state, 'TASK_STATE_REJECTED');
});

test('missing FIT is rejected when verification is on', async () => {
  const [status] = await handleHttp('POST', '/api/a2a', {}, JSON.stringify(assignment), { ...env, DK_SKIP_FIT: undefined });
  assert.equal(status, 401);
});

test('unknown method returns a JSON-RPC error', async () => {
  const [, body] = await handleHttp('POST', '/api/a2a', {}, JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'Nope' }), env);
  assert.equal((body as { error: { code: number } }).error.code, -32601);
});
