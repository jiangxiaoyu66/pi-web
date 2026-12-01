import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createJiti } from 'jiti';

const { GET } = await createJiti(import.meta.url, { alias: { '@': process.cwd() } }).import('./route.ts');
test('preview only serves authorized project directories and disables caching', async t => {
  const root = mkdtempSync(join(tmpdir(), 'preview-')), outside = mkdtempSync(join(tmpdir(), 'outside-'));
  globalThis.__piAllowedRootsCache = { roots: new Set([root]), expiresAt: Infinity };
  t.after(() => { delete globalThis.__piAllowedRootsCache; for (const d of [root, outside]) rmSync(d, { recursive: true, force: true }); });
  symlinkSync(outside, join(root, 'link'), 'dir');
  const get = cwd => GET(new Request('http://localhost/api/miro/project-prompt?' + new URLSearchParams({ cwd })));
  for (const cwd of ['', '.', root + '/../', outside, join(root, 'link')]) assert.equal((await get(cwd)).ok, false);
  const r = await get(root);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /no-store/);
  const preview = await r.json();
  assert.equal(preview.live, null);
  assert.deepEqual(preview.files, []);
  assert.match(preview.assembled, /^You are a coding assistant/);
});

test('returns only the selected live prompt for the exact authorized cwd', async t => {
  const root = mkdtempSync(join(tmpdir(), 'preview-live-'));
  const child = join(root, 'child');
  mkdirSync(child);
  writeFileSync(join(root, 'AGENTS.md'), 'project source body');
  globalThis.__piAllowedRootsCache = { roots: new Set([root]), expiresAt: Infinity };
  const previous = globalThis.__piSessions;
  t.after(() => {
    globalThis.__piSessions = previous;
    delete globalThis.__piAllowedRootsCache;
    rmSync(root, { recursive: true, force: true });
  });
  const reads = [];
  const fake = (id, cwd, text, active) => [id, {
    sessionId: id, cwd, isAlive: () => true, isRunning: () => active,
    inner: { sessionManager: { getHeader: () => ({ id, cwd }), getEntries: () => [], getSessionFile: () => '', getSessionName: () => id } },
    async send(cmd) { assert.deepEqual(cmd, { type: 'get_state' }); reads.push(id); return { systemPrompt: text }; },
  }];
  globalThis.__piSessions = new Map([
    fake('empty', root, '', false), fake('active', root, 'actual runtime body', true),
    fake('nested', child, 'nested private body', true),
  ]);
  const get = (id) => GET(new Request('http://localhost/api/miro/project-prompt?' + new URLSearchParams({ cwd: root, ...(id ? { sessionId: id } : {}) })));
  const result = await (await get()).json();
  assert.deepEqual(result.sessions.map(s => s.id), ['active', 'empty']);
  assert.deepEqual(result.live, { id: 'active', text: 'actual runtime body' });
  assert.equal(result.files[0].text, 'project source body');
  assert.deepEqual((await (await get('empty')).json()).live, { id: 'empty', text: '' });
  const refused = await get('nested');
  assert.equal(refused.status, 404);
  assert.doesNotMatch(await refused.text(), /nested private body/);
  assert.deepEqual(reads, ['active', 'empty']);
  globalThis.__piSessions.clear();
  const fallback = await (await get()).json();
  assert.equal(fallback.live, null);
  assert.match(fallback.assembled, /project source body/);
});
