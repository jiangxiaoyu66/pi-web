import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createJiti } from 'jiti';

test('nested API edit, single/batch switches and delete retain original file and scope', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nested-agent-api-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(root, 'global');
  try {
    const jiti = createJiti(import.meta.url, { alias: { '@': process.cwd() } });
    const { PUT, PATCH, DELETE } = await jiti.import('./route.ts');
    const { allowFileRoot } = await jiti.import('../../../../lib/file-access.ts');
    const { listSubagentProfileSources } = await jiti.import('../../../../lib/subagents.ts');
    const cwd = join(root, 'project');
    allowFileRoot(cwd);
    const dir = join(cwd, '.pi/agents/team');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'different.md');
    writeFileSync(file, '---\nname: Nested\nforeign: retained\nenabled: true\n---\nBody');
    const call = (handler, method, data) => handler(new Request('http://localhost/api/subagents/profiles', {
      method, body: JSON.stringify({ cwd, scope: 'project', ...data }),
      headers: { 'Content-Type': 'application/json' },
    }));
    const profile = listSubagentProfileSources(cwd).find(p => p.name === 'Nested');
    assert.equal((await call(PUT, 'PUT', { profile: { ...profile, description: 'Updated' } })).status, 200);
    assert.match(readFileSync(file, 'utf8'), /description: Updated/);
    assert.equal((await call(PATCH, 'PATCH', { name: 'nested', enabled: false })).status, 200);
    assert.match(readFileSync(file, 'utf8'), /enabled: false/);
    const bulk = await call(PATCH, 'PATCH', { profiles: [{ scope: 'project', name: 'NESTED' }, { scope: 'global', name: 'Nested' }], enabled: true });
    assert.deepEqual((await bulk.json()).results.map(p => p.ok), [true, false]);
    assert.match(readFileSync(file, 'utf8'), /enabled: true/);
    assert.match(readFileSync(file, 'utf8'), /foreign: retained/);
    assert.equal(existsSync(join(cwd, '.pi/agents/Nested.md')), false);
    assert.equal((await call(DELETE, 'DELETE', { name: 'nested' })).status, 200);
    assert.equal(existsSync(file), false);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
