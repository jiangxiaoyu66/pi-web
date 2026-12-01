import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJiti } from 'jiti';

// Snapshot persistent contents, not atimes or the SDK's transient trust lock.
function snapshot(dir) {
  return Object.fromEntries(readdirSync(dir, { withFileTypes: true }).map(d => {
    const path = join(dir, d.name);
    return [d.name, d.isDirectory() ? snapshot(path) : readFileSync(path, 'base64')];
  }));
}

test('GET previews the selected same-name project under its own trust decision without persistent changes', async t => {
  const box = realpathSync(mkdtempSync(join(tmpdir(), 'preview-ab-')));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const agent = join(box, 'agent');
  mkdirSync(agent);
  for (const [key, value] of [['HOME', box], ['PI_CODING_AGENT_DIR', agent]]) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const { ProjectTrustStore, getAgentDir } = await import('@earendil-works/pi-coding-agent');
  assert.equal(getAgentDir(), agent);
  const { GET } = await createJiti(import.meta.url, { alias: { '@': process.cwd() } }).import('./route.ts');
  const roots = ['A', 'B'].map(id => {
    const cwd = join(box, id, 'demo');
    mkdirSync(join(cwd, '.pi'), { recursive: true });
    for (const [file, value] of [['AGENTS.md', 'context'], ['.pi/SYSTEM.md', 'system'], ['.pi/APPEND_SYSTEM.md', 'append']]) writeFileSync(join(cwd, file), `${id}-${value}`);
    writeFileSync(join(cwd, '..', 'AGENTS.md'), 'ancestor-marker');
    return cwd;
  });
  globalThis.__piAllowedRootsCache = { roots: new Set(roots), expiresAt: Infinity };
  t.after(() => { delete globalThis.__piAllowedRootsCache; });
  new ProjectTrustStore(agent).setMany(roots.map((path, i) => ({ path, decision: i === 0 })));
  const initial = snapshot(box);
  for (const i of [0, 1, 0]) {
    const cwd = roots[i], id = i ? 'B' : 'A';
    const res = await GET(new Request('http://localhost/?' + new URLSearchParams({ cwd })));
    assert.equal(res.status, 200);
    const p = await res.json();
    assert.equal(p.trusted, !i);
    assert.ok(p.assembled.includes(`<cwd>\n${cwd}\n</cwd>`));
    assert.ok(p.assembled.includes(`${id}-context`));
    assert.doesNotMatch(JSON.stringify(p), /ancestor-marker/);
    assert.doesNotMatch(p.assembled, i ? /A-context|[AB]-(system|append)/ : /B-(context|system|append)/);
    assert.equal(p.live, null);
    assert.deepEqual(p.sessions, []);
    if (!i) assert.match(p.assembled, /^A-system[\s\S]*A-append[\s\S]*A-context/);
    assert.deepEqual(p.files.map(f => f.name), [...(i ? [] : ['.pi/SYSTEM.md', '.pi/APPEND_SYSTEM.md']), 'AGENTS.md']);
    assert.deepEqual(snapshot(box), initial);
  }
});
