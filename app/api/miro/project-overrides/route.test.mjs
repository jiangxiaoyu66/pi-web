import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createJiti } from 'jiti';
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent';

const jiti = createJiti(import.meta.url, { alias: { '@': process.cwd() } });
const { GET, PATCH } = await jiti.import('./route.ts');
const { projectSkillsHook } = await jiti.import('../../../../lib/miro-project-runtime.ts');
const url = 'http://localhost/api/miro/project-overrides';

test('route isolates two allowed projects and refuses linked project and invalid patch', async t => {
  const a = mkdtempSync(join(tmpdir(), 'miro-a-')), b = mkdtempSync(join(tmpdir(), 'miro-b-'));
  globalThis.__piAllowedRootsCache = { expiresAt: Infinity, roots: new Set([a, b]) };
  t.after(() => {
    delete globalThis.__piAllowedRootsCache;
    for (const dir of [a, b]) rmSync(dir, { recursive: true, force: true });
  });
  const patch = (cwd, enabled) => PATCH(new Request(url, { method: 'PATCH', body: JSON.stringify({ cwd, kind: 'agents', name: 'review', enabled }) }));
  const get = cwd => GET(new Request(`${url}?cwd=${encodeURIComponent(cwd)}`));
  assert.ok((await patch(a, false)).ok);
  assert.deepEqual(await (await get(a)).json(), { skills: {}, agents: { review: false } });
  assert.deepEqual(await (await get(b)).json(), { skills: {}, agents: {} });
  symlinkSync(b, join(a, 'escape'), 'dir');
  assert.ok(!(await patch(join(a, 'escape'), true)).ok);
  assert.ok(!(await patch(a, 'true')).ok);
  assert.deepEqual(await (await patch(a, null)).json(), { skills: {}, agents: {} });
});

test('skill switches are retired: the hook applies no web policy and a skills PATCH is refused, not faked', async t => {
  const root = mkdtempSync(join(tmpdir(), 'miro-skill-policy-'));
  const agentDir = mkdtempSync(join(tmpdir(), 'miro-skill-policy-agent-'));
  const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  globalThis.__piAllowedRootsCache = { expiresAt: Infinity, roots: new Set([root]) };
  t.after(() => {
    if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
    delete globalThis.__piAllowedRootsCache;
    for (const dir of [root, agentDir]) rmSync(dir, { recursive: true, force: true });
  });
  const trust = new ProjectTrustStore(agentDir);
  const patch = (kind, name, enabled) => PATCH(new Request(url, { method: 'PATCH', body: JSON.stringify({ cwd: root, kind, name, enabled }) }));
  const catalog = { skills: [{ name: 'review', disableModelInvocation: true }, { name: 'new-skill' }], diagnostics: [] };
  // The hook is the identity on what the SDK discovered: loaded, manual-only kept, nothing added or removed,
  // and nothing depends on the file or on trust (the SDK already decided both).
  const load = () => projectSkillsHook(root)(catalog);
  assert.deepEqual(load(), catalog, 'untrusted: the SDK result passes through untouched');
  assert.deepEqual(load(), projectSkillsHook(root, undefined)(catalog));
  trust.set(root, true);
  assert.deepEqual(load(), catalog, 'trusted: still untouched');
  // A legacy private switch, either way, changes nothing at runtime and is never cleared.
  for (const enabled of [true, false]) {
    assert.ok((await patch('agents', 'explore', enabled)).ok, 'agents writes keep working');
  }
  // A skills write is refused with 410 and an explanation; the file is not touched by it.
  for (const enabled of [true, false, null]) {
    const response = await patch('skills', 'review', enabled);
    assert.equal(response.status, 410, 'refused, not accepted and ignored');
    const body = await response.json();
    assert.match(body.error, /settings\.json|disable-model-invocation/);
  }
  assert.deepEqual(await (await GET(new Request(`${url}?cwd=${encodeURIComponent(root)}`))).json(), { skills: {}, agents: { explore: false } });
  assert.deepEqual(readdirSync(join(root, '.pi')), ['miro-project-overrides.json'], 'no lock directory is left behind');
});

test('concurrent agent patches through the route keep every key', async t => {
  const root = mkdtempSync(join(tmpdir(), 'miro-race-'));
  globalThis.__piAllowedRootsCache = { expiresAt: Infinity, roots: new Set([root]) };
  t.after(() => { delete globalThis.__piAllowedRootsCache; rmSync(root, { recursive: true, force: true }); });
  const responses = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    PATCH(new Request(url, { method: 'PATCH', body: JSON.stringify({ cwd: root, kind: 'agents', name: `agent-${i}`, enabled: true }) }))));
  assert.ok(responses.every(response => response.ok));
  const { agents } = await (await GET(new Request(`${url}?cwd=${encodeURIComponent(root)}`))).json();
  assert.deepEqual(Object.keys(agents).sort(), Array.from({ length: 8 }, (_, i) => `agent-${i}`).sort());
});
