import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { pluginGroupKey } = await jiti.import('./plugin-group-model.ts');
const { getMcpCategoryBucketKey: bucket } = await jiti.import('./mcp-categories.ts');

test('plugin identity separates equal package and extension paths and both scopes', () => {
  const keys = ['global', 'project'].flatMap(scope => ['package', 'extension'].map(form => pluginGroupKey(scope, form, '/same.ts')));
  assert.equal(new Set(keys).size, 4);
  assert.equal(keys[0], pluginGroupKey('global', 'package', '/same.ts'));
});

test('workspace route seeds legacy groups, saves mixed assignments and returns only the authorized workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pi-mixed-groups-'));
  const a = join(root, 'a'), b = join(root, 'b');
  const oldDir = process.env.PI_CODING_AGENT_DIR;
  const oldCache = globalThis.__piAllowedRootsCache;
  process.env.PI_CODING_AGENT_DIR = root;
  globalThis.__piAllowedRootsCache = { roots: new Set([a, b]), expiresAt: Date.now() + 60_000 };
  try {
    await Promise.all([mkdir(a), mkdir(b)]);
    const file = await jiti.import('./mcp-categories-file.ts');
    const legacy = (operation) => file.updateMcpCategoriesFile({ version: 1, operation }, 'plugins');
    for (const [bucketKey, name] of [[bucket('global'), 'Tools'], [bucket('project', a), 'tools'], [bucket('project', b), 'Private B']]) {
      await legacy({ type: 'create', bucketKey, id: 'old', name });
      await legacy({ type: 'move', bucketKey, serverName: '/same.ts', categoryId: 'old' });
    }
    const legacyText = await readFile(file.getMcpCategoriesPath('plugins'), 'utf8');
    const { GET, POST } = await jiti.import('../app/api/plugin-groups/categories/route.ts');
    const request = (cwd, operation) => new Request(`http://localhost/api/plugin-groups/categories?${new URLSearchParams({ cwd })}`, operation ? {
      method: 'POST', headers: { 'Content-Type': 'application/json', host: 'localhost', origin: 'http://localhost' }, body: JSON.stringify({ version: 1, operation }),
    } : undefined);
    const bucketKey = bucket('project', a);
    const before = await (await GET(request(a))).json();
    assert.equal(before.exists, false);
    assert.deepEqual(Object.keys(before.preferences.buckets), [bucketKey]);
    const initial = before.preferences.buckets[bucketKey];
    assert.deepEqual(initial.categories.map(c => c.name), ['Tools']);
    const id = initial.categories[0].id;
    assert.equal(initial.assignments[pluginGroupKey('global', 'package', '/same.ts')], id);
    assert.equal(initial.assignments[pluginGroupKey('project', 'package', '/same.ts')], id);
    assert.equal(file.readMcpCategories('plugin-groups').exists, false);
    const op = (operation) => POST(request(a, { bucketKey, ...operation }));
    const extension = pluginGroupKey('project', 'extension', '/same.ts');
    for (const operation of [{ type: 'move', serverName: extension, categoryId: id }, { type: 'rename', id, name: 'Daily tools' }, { type: 'collapse', id, collapsed: true }]) {
      assert.equal((await op(operation)).status, 200);
    }
    const fresh = await createJiti(import.meta.url, { moduleCache: false }).import('./mcp-categories-file.ts');
    const saved = fresh.readMcpCategories('plugin-groups').preferences.buckets[bucketKey];
    assert.deepEqual(saved.categories, [{ id, name: 'Daily tools' }]);
    assert.equal(saved.assignments[extension], id);
    assert.equal(Object.keys(saved.assignments).length, 3);
    assert.deepEqual(saved.collapsed, [id]);
    const other = await (await GET(request(b))).json();
    assert.deepEqual(Object.keys(other.preferences.buckets), [bucket('project', b)]);
    assert.deepEqual(other.preferences.buckets[bucket('project', b)].categories.map(c => c.name), ['Tools', 'Private B']);
    assert.equal((await GET(request(root))).status, 403);
    assert.equal((await op({ type: 'delete', bucketKey: bucket('project', b), id })).status, 400);
    const deleted = await (await op({ type: 'delete', id })).json();
    assert.deepEqual(deleted.preferences.buckets[bucketKey].assignments, {});
    assert.equal(await readFile(file.getMcpCategoriesPath('plugins'), 'utf8'), legacyText);
    assert.equal(file.readMcpCategories().exists, false);
  } finally {
    if (oldDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldDir;
    globalThis.__piAllowedRootsCache = oldCache;
    await rm(root, { recursive: true, force: true });
  }
});
