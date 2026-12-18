import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adfToText,
  hasDecisionSignal,
  heuristicConflicts,
  heuristicExtract,
  htmlToText,
  inferTags,
  relevance,
  tokenize,
  decisionId,
} from '../src/core/text.ts';
import type { Decision, WorkItem } from '../src/core/types.ts';

const ADR = `<h1>ADR-001: Database choice</h1>
<p>Status: Accepted.</p>
<p>We decided to use PostgreSQL instead of MongoDB because we need relational integrity and transactions across orders and payments.</p>
<p>Should we revisit this next year?</p>`;

function mkDecision(over: Partial<Decision>): Decision {
  return {
    id: 'dk_x',
    title: 'Use Postgres instead of MongoDB',
    summary: 'We decided to use PostgreSQL instead of MongoDB',
    rationale: 'Relational integrity and transactions',
    alternatives: ['MongoDB'],
    tags: ['database'],
    status: 'active',
    decidedBy: [],
    decidedAt: '2026-06-01',
    source: { product: 'confluence', id: '1', url: 'https://x/wiki/1', excerpt: 'We decided to use PostgreSQL instead of MongoDB' },
    linkedWork: [],
    confidence: 0.9,
    createdAt: '2026-06-01',
    updatedAt: '2026-06-01',
    ...over,
  };
}

test('signal filter skips chatter and keeps decisions', () => {
  assert.equal(hasDecisionSignal('Lunch at noon?'), false);
  assert.equal(hasDecisionSignal('We decided to use PostgreSQL instead of MongoDB.'), true);
});

test('htmlToText keeps sentences', () => {
  const t = htmlToText(ADR);
  assert.match(t, /We decided to use PostgreSQL instead of MongoDB/);
  assert.doesNotMatch(t, /<p>/);
});

test('adfToText flattens Jira ADF', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'world' }] }] };
  assert.equal(adfToText(doc).trim(), 'Hello world');
});

test('heuristic extractor finds the ADR decision and rejected option, ignores questions', () => {
  const found = heuristicExtract(htmlToText(ADR));
  assert.equal(found.length, 1);
  const d = found[0];
  assert.match(d.title, /PostgreSQL instead of MongoDB/i);
  assert.deepEqual(d.alternatives, ['MongoDB']);
  assert.ok(d.tags.includes('database'));
  assert.match(d.rationale, /relational integrity/i);
  assert.ok(d.confidence >= 0.6);
});

test('heuristic extractor handles "no custom passwords" rule', () => {
  const found = heuristicExtract('Auth approach. We will use Atlassian OAuth for sign in, no custom passwords, because we do not want to store credentials.');
  assert.ok(found.length >= 1);
  assert.ok(found[0].tags.includes('auth'));
});

test('drift: MongoDB session cache conflicts with Postgres decision', () => {
  const work: WorkItem = { product: 'jira', id: 'DK-1', url: 'u', title: 'Add MongoDB cache for sessions', description: 'Store sessions in a MongoDB collection.' };
  const c = heuristicConflicts(work, [mkDecision({})]);
  assert.equal(c.length, 1);
  assert.equal(c[0].severity, 'high');
  assert.match(c[0].reason, /mongodb/i);
});

test('drift: custom password login conflicts with OAuth decision', () => {
  const d = mkDecision({ id: 'dk_auth', title: 'Use Atlassian OAuth, no custom passwords', summary: 'We will use Atlassian OAuth for sign in, no custom passwords', alternatives: ['Custom passwords'], tags: ['auth'] });
  const work: WorkItem = { product: 'jira', id: 'DK-2', url: 'u', title: 'Build custom password login', description: 'Email + password form with bcrypt.' };
  const c = heuristicConflicts(work, [d]);
  assert.equal(c.length, 1);
});

test('drift: GraphQL PR conflicts with REST decision', () => {
  const d = mkDecision({ id: 'dk_api', title: 'Use REST not GraphQL for public APIs', summary: 'We chose REST instead of GraphQL', alternatives: ['GraphQL'], tags: ['api'] });
  const work: WorkItem = { product: 'bitbucket', id: 'repo#1', url: 'u', title: 'Add GraphQL endpoint for orders', description: 'Adds /graphql', changedFiles: ['src/graphql/schema.graphql'] };
  assert.equal(heuristicConflicts(work, [d]).length, 1);
});

test('drift: unrelated work raises nothing; superseded decisions are ignored', () => {
  const work: WorkItem = { product: 'jira', id: 'DK-3', url: 'u', title: 'Add dark mode toggle', description: 'UI only' };
  assert.equal(heuristicConflicts(work, [mkDecision({})]).length, 0);
  const work2: WorkItem = { product: 'jira', id: 'DK-4', url: 'u', title: 'Add MongoDB cache', description: '' };
  assert.equal(heuristicConflicts(work2, [mkDecision({ status: 'superseded' })]).length, 0);
});

test('relevance ranks the database decision for a database question', () => {
  const db = mkDecision({});
  const api = mkDecision({ id: 'dk_api', title: 'Use REST not GraphQL', summary: 'REST', alternatives: ['GraphQL'], tags: ['api'], rationale: 'tooling' });
  const q = tokenize('why did we pick postgres as our database');
  assert.ok(relevance(q, db) > relevance(q, api));
  assert.deepEqual(inferTags('structured JSON logging only'), ['logging']);
});

test('decision ids are stable', () => {
  assert.equal(decisionId('123', 'Use Postgres'), decisionId('123', 'use postgres '));
  assert.notEqual(decisionId('123', 'Use Postgres'), decisionId('124', 'Use Postgres'));
});
