import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { DefaultResourceLoader, ProjectTrustStore } from '@earendil-works/pi-coding-agent';
const jiti = createJiti(import.meta.url);
// Resolved from this file, so the child processes below do not depend on the test's cwd.
const moduleDir = fileURLToPath(new URL('.', import.meta.url));
const jitiPath = join(moduleDir, '../node_modules/jiti/lib/jiti.mjs');
const { readProjectOverrides, patchProjectOverrides: patch, patchProjectOverridesLocked: patchLocked } = await jiti.import('./miro-project-overrides.ts');

function temp(t) {
  const path = mkdtempSync(join(tmpdir(), 'miro-overrides-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test('an aged writer lock cannot be taken over', async t => {
  const cwd = temp(t);
  patch(cwd, 'agents', 'existing', true);
  const lock = join(cwd, '.pi', 'miro-project-overrides.json.lock');
  mkdirSync(lock);
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  const before = readFileSync(join(cwd, '.pi', 'miro-project-overrides.json'), 'utf8');
  await assert.rejects(patchLocked(cwd, 'agents', 'new', true), /locked by another process/);
  assert.equal(readFileSync(join(cwd, '.pi', 'miro-project-overrides.json'), 'utf8'), before);
  assert.ok(readdirSync(join(cwd, '.pi')).includes('miro-project-overrides.json.lock'));
});

function isolatedAgentDir(t) {
  const agentDir = temp(t);
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => { if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous; });
  return agentDir;
}

test('invalid changes, linked directories and dangling destinations are refused', async t => {
  const cwd = temp(t), outside = temp(t);
  for (const args of [['skills', '../escape', true], ['agents', '__proto__', false], ['other', 'ok', true], ['skills', 'ok', 1]]) {
    assert.throws(() => patch(cwd, ...args));
    await assert.rejects(patchLocked(cwd, ...args));
  }
  symlinkSync(outside, join(cwd, '.pi'), 'dir');
  assert.throws(() => patch(cwd, 'skills', 'ok', true));
  rmSync(join(cwd, '.pi'));
  mkdirSync(join(cwd, '.pi'));
  symlinkSync(join(outside, 'missing'), join(cwd, '.pi/miro-project-overrides.json'));
  assert.throws(() => readProjectOverrides(cwd));
  assert.throws(() => patch(cwd, 'agents', 'ok', null));
});

test('the SDK alone decides skills: stored skill flags are ignored and manual-only stays manual-only', async t => {
  const cwd = temp(t), agentDir = isolatedAgentDir(t);
  const { projectSkillsHook } = await jiti.import('./miro-project-runtime.ts');
  const dir = join(agentDir, 'skills/review');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: review\ndescription: Review\ndisable-model-invocation: true\n---\nReview');
  const loader = new DefaultResourceLoader({ cwd, agentDir, noExtensions: true, skillsOverride: projectSkillsHook(cwd) });
  // What the pi CLI loads with no host policy at all.
  const cli = new DefaultResourceLoader({ cwd, agentDir, noExtensions: true });
  const loaded = () => loader.getSkills().skills.map(s => [s.name, s.disableModelInvocation]);
  const cliLoaded = () => cli.getSkills().skills.map(s => [s.name, s.disableModelInvocation]);
  await cli.reload();
  await loader.reload();
  assert.deepEqual(loaded(), cliLoaded(), 'untrusted: same as the CLI');
  // Legacy data: an old private switch, either way, must not change what the SDK loads.
  for (const flag of [false, true]) {
    patch(cwd, 'skills', 'review', flag);
    await loader.reload();
    assert.deepEqual(loaded(), cliLoaded(), `stored skills.review=${flag} is retained but not executed`);
  }
  new ProjectTrustStore(agentDir).set(cwd, true);
  await cli.reload();
  await loader.reload();
  assert.deepEqual(loaded(), cliLoaded(), 'trusted: same as the CLI');
  assert.equal(readProjectOverrides(cwd).skills.review, true, 'old data is kept, never cleared');
  // `true` no longer grants model visibility: manual-only stays manual-only.
  // (Other skills may come from the host's own ~/.agents/skills; only `review` is ours.)
  const review = () => loader.getSkills().skills.find(s => s.name === 'review');
  assert.equal(review()?.disableModelInvocation, true);
  assert.deepEqual(review(), cli.getSkills().skills.find(s => s.name === 'review'));
  // A nested projection (a role's named skills) still composes inside the hook.
  const seen = [];
  const nested = projectSkillsHook(cwd, base => { seen.push(base.skills.map(s => s.name)); return { ...base, skills: [] }; });
  assert.deepEqual(nested({ skills: loader.getSkills().skills, diagnostics: [] }).skills, []);
  assert.deepEqual(seen, [loader.getSkills().skills.map(s => s.name)]);
  assert.ok(seen[0].includes('review'));
  // Nothing auto-enables a manual-only skill: the model's catalog (what the session builds from the
  // same list) skips it even though a legacy `true` is stored, and `/skill:` still expands it by name.
  const { formatSkillsForPrompt } = await import('@earendil-works/pi-coding-agent');
  const catalog = formatSkillsForPrompt(loader.getSkills().skills);
  assert.ok(!catalog.includes('<name>review</name>'), 'manual-only is not advertised to the model');
  assert.ok(cli.getSkills().skills.every(s => catalog.includes(`<name>${s.name}</name>`) === !s.disableModelInvocation), 'every other skill is advertised exactly when not manual-only');
});

test('concurrent patches keep every change (locked read-modify-write)', async t => {
  const cwd = temp(t);
  // Ten writers, each to its own key, all racing on one file.
  await Promise.all(Array.from({ length: 10 }, (_, i) => patchLocked(cwd, 'agents', `agent-${i}`, true)));
  assert.deepEqual(Object.keys(readProjectOverrides(cwd).agents).sort(), Array.from({ length: 10 }, (_, i) => `agent-${i}`).sort());
  // A delete racing an add: the add survives, the delete removes only its own key.
  await Promise.all([patchLocked(cwd, 'agents', 'agent-0', null), patchLocked(cwd, 'agents', 'agent-10', true)]);
  const agents = readProjectOverrides(cwd).agents;
  assert.equal(agents['agent-0'], undefined);
  assert.equal(agents['agent-10'], true);
  assert.equal(Object.keys(agents).length, 10);
  // Both halves of the file survive a race: the skills map is still readable.
  await Promise.all([patchLocked(cwd, 'skills', 'legacy', true), patchLocked(cwd, 'agents', 'agent-11', true)]);
  const expected = {
    skills: { legacy: true },
    agents: { ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`agent-${i + 1}`, true])), 'agent-10': true, 'agent-11': true },
  };
  // Invalid input is still refused, before any lock or write.
  await assert.rejects(patchLocked(cwd, 'other', 'ok', true));
  await assert.rejects(patchLocked(cwd, 'agents', '../escape', true));
  // The lock directory is cleaned up afterwards.
  assert.deepEqual(readdirSync(join(cwd, '.pi')), ['miro-project-overrides.json']);
  const plain = (value) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(readProjectOverrides(cwd)), plain(expected));
  assert.deepEqual(readdirSync(join(cwd, '.pi')), ['miro-project-overrides.json']);
});

test('separate processes racing on one file keep every change (cross-process lock)', async t => {
  const cwd = temp(t);
  // Each child is its own process, so the in-process queue cannot help: only the
  // lock and the read inside it keep the others' keys. Four children x three writes.
  const moduleUrl = new URL('./miro-project-overrides.ts', import.meta.url).href;
  const source = [
    `import { createJiti } from ${JSON.stringify(jitiPath)};`,
    `const { patchProjectOverridesLocked } = await createJiti(import.meta.url).import(${JSON.stringify(moduleUrl)});`,
    'for (let r = 0; r < 3; r++) await patchProjectOverridesLocked(process.argv[2], "agents", "agent-" + process.argv[3], r % 2 === 0);',
  ].join('\n');
  const script = join(cwd, 'child.mjs');
  writeFileSync(script, source);
  const results = Array.from({ length: 4 }, (_, i) => spawnSync(process.execPath, ['--experimental-strip-types', script, cwd, String(i)], { encoding: 'utf8' }));
  for (const [i, result] of results.entries()) assert.equal(result.status, 0, `child ${i}:\n${result.stderr}`);
  const agents = readProjectOverrides(cwd).agents;
  assert.deepEqual(Object.keys(agents).sort(), ['agent-0', 'agent-1', 'agent-2', 'agent-3']);
  assert.ok(Object.values(agents).every(flag => flag === true), 'the last write of each child (r=2 -> true) is kept');
  assert.deepEqual(readdirSync(join(cwd, '.pi')), ['miro-project-overrides.json'], 'no lock directory is left behind');
});

test('a lock-free synchronous write detects a document renamed since it read (pure check; end-to-end window is not injectable)', async t => {
  const { documentChanged } = await jiti.import('./miro-project-overrides.ts');
  const doc = (mtimeMs, size) => ({ mtimeMs, size });
  // Same write: nothing to report.
  assert.equal(documentChanged(doc(1, 10), doc(1, 10)), false);
  assert.equal(documentChanged(null, null), false, 'no document before and still none');
  // Another writer renamed a new document in between.
  assert.equal(documentChanged(doc(1, 10), doc(2, 10)), true, 'new mtime');
  assert.equal(documentChanged(doc(1, 10), doc(1, 11)), true, 'new size');
  assert.equal(documentChanged(null, doc(1, 10)), true, 'document appeared');
  assert.equal(documentChanged(doc(1, 10), null), true, 'document vanished');
  // The helper is wired into the synchronous path: an unobstructed write still lands and
  // keeps the earlier keys (a plain read-modify-write on a quiet file).
  const cwd = temp(t);
  patch(cwd, 'agents', 'seed', true);
  patch(cwd, 'agents', 'from-sync', true);
  assert.deepEqual({ ...readProjectOverrides(cwd).agents }, { seed: true, 'from-sync': true });
  // And it is the only guard the synchronous helper has: it takes no lock.
  const source = readFileSync(new URL('./miro-project-overrides.ts', import.meta.url), 'utf8');
  const sync = source.slice(source.indexOf('export function patchProjectOverrides('), source.indexOf('export function patchProjectOverridesLocked('));
  assert.ok(!/lockfile|serializeByKey/.test(sync), 'the synchronous helper stays lock-free');
  assert.match(sync, /applyPatch\(/);
  assert.match(source.slice(source.indexOf('function applyPatch('), source.indexOf('function snapshot(')), /documentChanged\(before, snapshot\(cwd\)\)[\s\S]*?throw new Error\("Project overrides changed while this edit was being prepared/);
});

test('agent resolution follows trust and project overrides; null restores the source rule', async t => {
  const cwd = temp(t), agentDir = isolatedAgentDir(t);
  const { resolveSubagentProfile, listSubagentProfiles } = await jiti.import('./subagents.ts');
  const { writeInheritedBuiltIn } = await jiti.import('./subagent-settings.ts');
  // Make `explore` a built-in that projects inherit by default (the user-level setting),
  // so the override switch has something true to flip and `null` has a source to return to.
  writeInheritedBuiltIn('explore', true);
  // Untrusted: the SDK does not load project-scoped resolution, overrides are not consulted.
  assert.equal(resolveSubagentProfile(cwd, 'explore'), undefined, 'untrusted project: built-ins are not offered');
  patch(cwd, 'agents', 'explore', false);
  assert.equal(resolveSubagentProfile(cwd, 'explore'), undefined, 'untrusted project: a stored off changes nothing');
  new ProjectTrustStore(agentDir).set(cwd, true);
  assert.equal(resolveSubagentProfile(cwd, 'explore'), undefined, 'trusted: a stored off disables an inherited built-in');
  patch(cwd, 'agents', 'explore', true);
  assert.ok(resolveSubagentProfile(cwd, 'explore'), 'trusted: a stored on enables it');
  patch(cwd, 'agents', 'explore', null);
  assert.equal(readProjectOverrides(cwd).agents.explore, undefined, 'null removes the stored key');
  assert.ok(resolveSubagentProfile(cwd, 'explore'), 'null restores the source rule (inherited built-in)');
  // Case-insensitive key: the stored name is normalised, so `Explore` is the same agent.
  patch(cwd, 'agents', 'Explore', false);
  assert.equal(resolveSubagentProfile(cwd, 'explore'), undefined);
  assert.equal(listSubagentProfiles(cwd).find(p => p.name === 'explore')?.enabled, false);
  patch(cwd, 'agents', 'explore', null);
  assert.equal(listSubagentProfiles(cwd).find(p => p.name === 'explore')?.enabled, true);
});

test('a built-in that projects do not inherit stays off after null (existing agents rule, unchanged)', async t => {
  const cwd = temp(t), agentDir = isolatedAgentDir(t);
  const { resolveSubagentProfile } = await jiti.import('./subagents.ts');
  new ProjectTrustStore(agentDir).set(cwd, true);
  patch(cwd, 'agents', 'plan', false);
  assert.equal(resolveSubagentProfile(cwd, 'plan'), undefined);
  patch(cwd, 'agents', 'plan', true);
  assert.ok(resolveSubagentProfile(cwd, 'plan'), 'a project may still opt a built-in in');
  patch(cwd, 'agents', 'plan', null);
  assert.equal(resolveSubagentProfile(cwd, 'plan'), undefined, 'without `inheritInProjects` the built-in follows its source rule, which is not inherited');
});
