// Calls the real route handler, but only with isolated temporary agent/project roots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJiti } from 'jiti';

test('real PUT: skills/extensions omission preserves, [] empties, null clears, foreign keys survive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agents-tabs-api-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(root, 'agent');
  try {
    const jiti = createJiti(import.meta.url, { alias: { '@': process.cwd() }, moduleCache: false });
    const { PUT } = await jiti.import('../app/api/subagents/profiles/route.ts');
    const { allowFileRoot } = await jiti.import('../lib/file-access.ts');
    const { parseFrontmatter } = await jiti.import('../lib/frontmatter.ts');
    const cwd = join(root, 'project');
    await mkdir(join(cwd, '.pi', 'agents'), { recursive: true });
    allowFileRoot(cwd);
    const path = join(cwd, '.pi', 'agents', 'fixture.md');
    const seed = () => writeFile(path, '---\nskills: [review]\nextensions: [existing]\nload_skills: true\nload_extensions: true\nforeign: keep\n---\nPrompt');
    const save = async fields => {
      const response = await PUT(new Request('http://localhost/api/subagents/profiles', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd, scope: 'project', profile: { name: 'fixture', displayName: 'Fixture', description: '', systemPrompt: 'Prompt', tools: ['read'], loadSkills: true, loadExtensions: true, inheritContext: false, runInBackground: false, enabled: true, ...fields } }) }));
      assert.equal(response.status, 200, await response.clone().text());
      const data = (await response.json()).profile;
      const stored = parseFrontmatter(await readFile(path, 'utf8')).data;
      assert.equal(stored.foreign, 'keep');
      return { data, stored };
    };
    await seed();
    assert.deepEqual((await save({})).data.skills, ['review']);
    assert.deepEqual((await save({ skills: [] })).data.skills, []);
    const cleared = await save({ skills: null });
    assert.equal(cleared.data.skills, undefined);
    assert.equal(Object.hasOwn(cleared.stored, 'skills'), false);
    assert.deepEqual((await save({ skills: ['new-skill'] })).data.skills, ['new-skill']);
    assert.deepEqual((await save({})).data.extensions, ['existing']);
    for (const extensions of [[], ['replacement'], ['@team/adapter', 'custom']]) {
      const result = await save({ extensions });
      assert.deepEqual(result.data.extensions, extensions);
      assert.deepEqual(result.stored.extensions, extensions);
      assert.deepEqual((await save({})).data.extensions, extensions);
    }
    const reset = await save({ extensions: null });
    assert.equal(reset.data.extensions, undefined);
    assert.equal(Object.hasOwn(reset.stored, 'extensions'), false);
    // Preserve authored comma spelling on unchanged/omitted lists, including when disabled.
    await writeFile(path, '---\nextensions: "one, @team/two"\nforeign: keep\nexclude_extensions: [deny]\nallowed_subagents: [worker]\n---\nPrompt');
    for (const fields of [{}, { extensions: ['one', '@team/two'], loadExtensions: false }]) {
      const result = await save(fields);
      assert.equal(result.stored.extensions, 'one, @team/two');
      assert.deepEqual(result.stored.exclude_extensions, ['deny']);
      assert.deepEqual(result.stored.allowed_subagents, ['worker']);
    }
    // Wildcards retain their authored representation and their runtime meaning (all).
    const wildcard = await save({ extensions: ['*'] });
    assert.equal(wildcard.data.extensions, undefined);
    assert.deepEqual(wildcard.stored.extensions, ['*']);
    assert.deepEqual((await save({})).stored.extensions, ['*']);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});
