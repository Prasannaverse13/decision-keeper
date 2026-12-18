// Keeps the MCP tool contract (src/mcp/server.ts), the Rovo agent, the skills
// and the manifest in sync, and checks every handler is exported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parse } from 'yaml';

const manifest = parse(readFileSync('manifest.yml', 'utf8'));
const mods = manifest.modules;
const serverSrc = readFileSync('src/mcp/server.ts', 'utf8');
const indexSrc = readFileSync('src/index.ts', 'utf8');

const contractTools = [...serverSrc.matchAll(/name: '([a-z_]+)'/g)].map((m) => m[1]);
const contractInputs: Record<string, string[]> = {};
for (const block of serverSrc.split(/\n  \{\n/).slice(1)) {
  const name = block.match(/name: '([a-z_]+)'/)?.[1];
  const inputPart = block.split('input:')[1] || '';
  if (name) contractInputs[name] = [...inputPart.matchAll(/\b([a-zA-Z]+): \{ type:/g)].map((m) => m[1]);
}

test('rovo:mcp exposes exactly the contract tools', () => {
  assert.deepEqual([...mods['rovo:mcp'][0].tools].sort(), [...contractTools].sort());
});

test('every MCP tool is an action with matching inputs', () => {
  const actions = Object.fromEntries(mods.action.map((a: { key: string }) => [a.key, a]));
  for (const tool of contractTools) {
    assert.ok(actions[tool], `missing action ${tool}`);
    assert.deepEqual(Object.keys(actions[tool].inputs).sort(), [...contractInputs[tool]].sort(), `inputs differ for ${tool}`);
  }
});

test('agent and skills only use declared actions', () => {
  const keys = new Set(mods.action.map((a: { key: string }) => a.key));
  for (const k of mods['rovo:agent'][0].actions) assert.ok(keys.has(k), k);
  for (const s of mods['rovo:skill']) {
    for (const k of s.dependencies.tools) assert.ok(keys.has(k), k);
    const md = readFileSync(`${s.source.dir}/SKILL.md`, 'utf8');
    assert.match(md, new RegExp(`^---\\nname: ${s.key}\\n`), `SKILL.md name must match ${s.key}`);
    for (const k of s.dependencies.tools) assert.ok(md.includes(k), `${s.key} SKILL.md must mention ${k}`);
  }
});

test('every function handler is exported from src/index.ts', () => {
  for (const f of mods.function) {
    const name = f.handler.split('.')[1];
    assert.match(indexSrc, new RegExp(`\\b${name}\\b`), `handler ${name} not exported`);
  }
});

test('resources exist', () => {
  for (const r of manifest.resources) assert.ok(existsSync(r.path), r.path);
});
