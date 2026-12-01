import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, rmSync, realpathSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createJiti } from 'jiti';

test('recursive profiles preserve scoped identity, paths, foreign fields and filesystem boundaries', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'recursive-agents-')));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(root, 'global');
  try {
    const api = await createJiti(import.meta.url).import('./subagents.ts');
    const cwd = join(root, 'project');
    const global = join(root, 'global/agents');
    const project = join(cwd, '.pi/agents');
    mkdirSync(join(global, 'engineering'), { recursive: true });
    mkdirSync(project, { recursive: true });
    const nested = join(global, 'engineering/unrelated.md');
    const source = '---\nname: Scout\ndisplay_name: Zulu\nforeign_key: keep\ntools: read\nenabled: true\n---\nNested body\n';
    writeFileSync(nested, source);
    writeFileSync(join(project, 'Scout.md'), source.replace('Nested body', 'Project body'));
    const find = () => api.listSubagentProfileSources(cwd).find(p => p.scope === 'global' && p.name === 'Scout');
    assert.equal(find().filePath, nested);
    api.saveSubagentProfile(cwd, 'global', { ...find(), enabled: false });
    assert.equal(find().enabled, false);
    assert.equal(existsSync(join(global, 'Scout.md')), false);
    assert.match(readFileSync(nested, 'utf8'), /foreign_key: keep/);
    assert.match(readFileSync(join(project, 'Scout.md'), 'utf8'), /enabled: true/);
    // Source display sorting must not affect collision precedence.
    writeFileSync(join(global, 'root.md'), source.replace('Scout', 'SCOUT').replace('Zulu', 'Alpha'));
    assert.equal(api.listSubagentProfileSources(cwd).filter(p => p.scope === 'global' && p.name.toLowerCase() === 'scout').length, 1);
    api.deleteSubagentProfile(cwd, 'global', 'scout');
    assert.equal(existsSync(join(global, 'root.md')), false);
    assert.equal(find().filePath, nested);
    const outside = join(root, 'outside.md');
    writeFileSync(outside, source.replace('Scout', 'outside'));
    symlinkSync(outside, join(global, 'outside.md'));
    symlinkSync(global, join(global, 'engineering/loop'));
    symlinkSync(project, join(global, 'escape'));
    assert.equal(api.listSubagentProfileSources(cwd).some(p => p.name === 'outside'), false);
    assert.throws(() => api.saveSubagentProfile(cwd, 'global', { ...find(), name: 'outside' }), /symbolic link/);
    api.deleteSubagentProfile(cwd, 'global', 'SCOUT');
    assert.equal(existsSync(nested), false);
    assert.equal(existsSync(join(project, 'Scout.md')), true);
    mkdirSync(join(global, 'not-file.md'));
    assert.throws(() => api.saveSubagentProfile(cwd, 'global', { ...api.listSubagentProfileSources(cwd)[0], name: 'not-file' }), /regular profile/);
    writeFileSync(join(global, 'huge.md'), 'x'.repeat(1024 * 1024 + 1));
    assert.throws(() => api.listSubagentProfileSources(cwd), /byte limit/);
    unlinkSync(join(global, 'huge.md'));
    const deep = join(global, ...Array(17).fill('deep'));
    mkdirSync(deep, { recursive: true });
    assert.throws(() => api.listSubagentProfileSources(cwd), /depth limit/);
    rmSync(join(global, 'deep'), { recursive: true });
    const many = join(global, 'many');
    mkdirSync(many);
    for (let i = 0; i < 10001; i++) writeFileSync(join(many, String(i)), '');
    assert.throws(() => api.listSubagentProfileSources(cwd), /entry limit/);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
