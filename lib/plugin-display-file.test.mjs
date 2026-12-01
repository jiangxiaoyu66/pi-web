import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJiti } from 'jiti';
test('display metadata imports once without touching runtime settings or archive; concurrent changes survive', async () => {
 const root = await mkdtemp(join(tmpdir(), 'plugin-display-'));
 const old = process.env.PI_CODING_AGENT_DIR; process.env.PI_CODING_AGENT_DIR = root;
 try {
  const file = await createJiti(import.meta.url, { moduleCache: false }).import('./plugin-display-file.ts');
  assert.deepEqual(file.readPluginDisplay(), { version: 1, entries: {} });
  await mkdir(join(root,'plugin-archive'));
  const manifest = JSON.stringify({ local: [{ original: '/extensions/a.ts', archived: '/archive/a.ts', purpose: 'A' }], packages: [{ source: 'npm:pi-mcp-adapter', purpose: 'MCP' }] });
  await writeFile(join(root,'plugin-archive/manifest.json'), manifest);
  await writeFile(join(root,'settings.json'), '{"packages":[]}');
  const imported = await file.importPluginArchive(); assert.equal(Object.keys(imported.entries).length, 2);
  await Promise.all(Array.from({ length: 8 }, (_,i) => file.updatePluginDisplay(s => { s.entries[`test${i}`] = { purpose: String(i), deprecated: false }; })));
  assert.equal(Object.keys((await file.importPluginArchive()).entries).length, 10);
  assert.equal(await readFile(join(root,'settings.json'),'utf8'), '{"packages":[]}');
  assert.equal(await readFile(join(root,'plugin-archive/manifest.json'),'utf8'), manifest);
  await rm(join(root,'pi-web/plugin-display.json')); await symlink(join(root,'settings.json'), join(root,'pi-web/plugin-display.json'));
  assert.throws(() => file.readPluginDisplay());
 } finally { if (old === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = old; await rm(root,{recursive:true,force:true}); }
});
