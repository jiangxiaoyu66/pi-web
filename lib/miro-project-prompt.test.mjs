import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { projectPromptPreview, readLiveProjectPrompt } from './miro-project-prompt.ts';

function project(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'project-prompt-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}
test('exposes actual source text before and partial assembly after, without placeholders', t => {
  const cwd = project(t);
  mkdirSync(join(cwd, '.pi'));
  for (const [name, text] of Object.entries({ '.pi/SYSTEM.md': 'Custom', '.pi/APPEND_SYSTEM.md': 'Append', 'AGENTS.override.md': '\ufeff${HOME}', 'AGENTS.md': 'shadowed', '.env': 'credential' })) writeFileSync(join(cwd, name), text);
  const p = projectPromptPreview(cwd, true);
  assert.deepEqual(p.files.map(f => f.text), ['Custom', 'Append', '${HOME}']);
  assert.match(p.assembled, /^Custom\n\n<addendum>\nAppend/);
  assert.match(p.assembled, /\n\$\{HOME\}\n<\/project_instructions>/);
  assert.doesNotMatch(JSON.stringify(p), /shadowed|credential|〈/);
  assert.doesNotMatch(projectPromptPreview(cwd, false).assembled, /Custom|Append/);
});
test('distinguishes missing project source from a source blocked for safety', t => {
  const cwd = project(t), outside = project(t);
  assert.equal(projectPromptPreview(cwd, false).defaultOpening, true);
  assert.deepEqual(projectPromptPreview(cwd, false).files, []);
  writeFileSync(join(outside, 'SYSTEM.md'), 'secret');
  symlinkSync(outside, join(cwd, '.pi'), 'dir');
  symlinkSync(join(outside, 'SYSTEM.md'), join(cwd, 'AGENTS.md'));
  writeFileSync(join(cwd, 'AGENTS.override.md'), Buffer.alloc(65537));
  const result = projectPromptPreview(cwd, true);
  assert.deepEqual(result.parts.filter(p => 'id' in p).map(p => p.id), ['cwd']);
  assert.equal(result.defaultOpening, false);
  assert.deepEqual(result.skipped, ['.pi/SYSTEM.md', 'AGENTS.override.md']);
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});
test('maps repeated and multiline text by insertion position, matching SDK assembly without interpolation', async t => {
  const sdk = import.meta.resolve('@earendil-works/pi-coding-agent');
  const { buildSystemPrompt } = await import(new URL('./core/system-prompt.js', sdk));
  const cwd = project(t);
  mkdirSync(join(cwd, '.pi'));
  const text = 'Same {literal}\n${HOME}\n<addendum>';
  for (const file of ['.pi/SYSTEM.md', '.pi/APPEND_SYSTEM.md', 'AGENTS.md']) writeFileSync(join(cwd, file), text);
  const result = projectPromptPreview(cwd, true);
  assert.equal(result.assembled, buildSystemPrompt({ cwd, customPrompt: text, appendSystemPrompt: text, contextFiles: [{ path: join(cwd, 'AGENTS.md'), content: text }] }));
  assert.deepEqual(result.parts.filter(p => p.text === text).map(p => p.id), ['preamble', 'addendum', 'context']);
  const missing = project(t);
  assert.deepEqual(projectPromptPreview(missing, true).parts.filter(p => 'id' in p).map(p => p.id), ['cwd']);
});

test('discards a snapshot if the live wrapper changes project during the read', async t => {
  const cwd = project(t), outside = project(t);
  const session = { sessionId: 'a', cwd, isAlive: () => true, isRunning: () => true, async send() {
    this.cwd = outside;
    return { systemPrompt: 'wrong project' };
  } };
  assert.equal(await readLiveProjectPrompt(cwd, 'a', [{ id: 'a' }], () => session), null);
});
