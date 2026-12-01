import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
const { createMcpCategoriesClient } = await createJiti(import.meta.url).import('./mcp-categories-client.ts');
const preferences = { version: 1, buckets: {} };
const html = () => new Response('<!DOCTYPE html><html>Temporary failure</html>', { status: 500 });
function client(fetch) {
  return createMcpCategoriesClient({ domain: 'plugin-groups', fetch, storage() { throw Error('unexpected storage access'); } });
}
test('HTML read retries once and adopts confirmed JSON', async () => {
  let calls = 0;
  const store = client(async () => ++calls === 1 ? html() : Response.json({ exists: true, preferences }));
  await store.refresh();
  assert.equal(calls, 2);
  assert.equal(store.getSnapshot().ready, true);
  assert.equal(store.getSnapshot().error, null);
});
test('persistent HTML is bounded, preserves confirmed data and recovers on refresh', async () => {
  let broken = false, calls = 0;
  const store = client(async () => { calls++; return broken ? html() : Response.json({ exists: true, preferences }); });
  await store.refresh();
  const confirmed = store.getSnapshot().preferences;
  broken = true;
  await store.refresh();
  assert.equal(calls, 3);
  assert.equal(store.getSnapshot().preferences, confirmed);
  assert.equal(store.getSnapshot().ready, false);
  assert.match(store.getSnapshot().error, /HTML.*HTTP 500/);
  assert.doesNotMatch(store.getSnapshot().error, /DOCTYPE|Unexpected token/);
  broken = false;
  await store.refresh();
  assert.equal(store.getSnapshot().ready, true);
});
test('HTML after a write never retries a potentially committed mutation', async () => {
  let posts = 0;
  const store = client(async (_url, init) => {
    if (init.method === 'POST') { posts++; return html(); }
    return Response.json({ exists: true, preferences });
  });
  await store.refresh();
  await assert.rejects(store.apply({ type: 'create', bucketKey: '["global"]', id: 'a', name: 'Tools' }), /HTML/);
  assert.equal(posts, 1);
  assert.equal(store.getSnapshot().ready, false);
  assert.deepEqual(store.getSnapshot().preferences, preferences);
});
