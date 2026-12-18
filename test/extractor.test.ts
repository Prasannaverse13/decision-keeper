import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chosenTerms, isDuplicate, isReversal } from '../src/core/rules.ts';
import type { Decision } from '../src/core/types.ts';

const old = { id: 'dk_1', title: 'Use Postgres instead of MongoDB', summary: '', alternatives: ['MongoDB'], tags: ['database'], status: 'active', source: { product: 'confluence', id: '1' } } as unknown as Decision;

test('chosen terms come from before "instead of"', () => {
  assert.deepEqual(chosenTerms(old), ['postgres']);
});

test('moving to MongoDB from Postgres is a reversal', () => {
  assert.equal(isReversal({ title: 'Move sessions to MongoDB instead of Postgres', summary: '', alternatives: ['Postgres'] }, old), true);
});

test('restating the same choice is not a reversal but is a duplicate', () => {
  const c = { title: 'Use Postgres instead of MongoDB', summary: '', alternatives: ['MongoDB'], tags: ['database'] };
  assert.equal(isReversal(c, old), false);
  assert.equal(isDuplicate(c, 'jira:DK-9', old), true);
});

test('different topic is neither', () => {
  const c = { title: 'Use REST not GraphQL', summary: '', alternatives: ['GraphQL'], tags: ['api'] };
  assert.equal(isReversal(c, old), false);
  assert.equal(isDuplicate(c, 'jira:DK-9', old), false);
});

test('superseded decisions are never reversed again', () => {
  assert.equal(isReversal({ title: 'Move to MongoDB instead of Postgres', summary: '', alternatives: ['Postgres'] }, { ...old, status: 'superseded' }), false);
});
