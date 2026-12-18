// The demo story, end to end on the real seed content, with the LLM-free path:
// every ADR yields a decision, the retro page yields none, the two conflicting
// work items and the GraphQL PR are flagged, everything else is quiet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heuristicConflicts, heuristicExtract, htmlToText } from '../src/core/text.ts';
import type { Decision } from '../src/core/types.ts';

const src = readFileSync('seed/seed.ts', 'utf8');
const ADRS: Array<{ title: string; body: string }> = eval(`(${src.match(/const ADRS[^=]*= (\[[\s\S]*?\n\]);/)![1]})`);
const ISSUES: Array<{ summary: string; description: string; note: string }> = eval(`(${src.match(/const ISSUES[^=]*= (\[[\s\S]*?\n\]);/)![1]})`);

const decisions: Decision[] = ADRS.flatMap((a, n) =>
  heuristicExtract(htmlToText(a.body)).map((d, i) => ({ ...d, id: `adr${n}_${i}`, status: 'active', source: { product: 'confluence', id: String(n), url: '', excerpt: d.excerpt } }) as unknown as Decision),
);

test('each ADR page yields at least one decision; the retro page yields none', () => {
  ADRS.forEach((a) => {
    const n = heuristicExtract(htmlToText(a.body)).length;
    if (a.title.startsWith('ADR')) assert.ok(n >= 1, a.title);
    else assert.equal(n, 0, a.title);
  });
});

test('only the two conflicting work items drift', () => {
  for (const i of ISSUES) {
    const hits = heuristicConflicts({ product: 'jira', id: 'DK-x', url: '', title: i.summary, description: i.description }, decisions);
    assert.equal(hits.length > 0, i.note.startsWith('conflicts'), `${i.summary}: ${JSON.stringify(hits)}`);
  }
});

test('the GraphQL pull request drifts from the REST decision', () => {
  const hits = heuristicConflicts(
    { product: 'bitbucket', id: 'web-api#1', url: '', title: 'Add GraphQL endpoint for orders', description: 'Adds a public /graphql endpoint', changedFiles: ['src/graphql/schema.graphql'] },
    decisions,
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].severity, 'high');
});
