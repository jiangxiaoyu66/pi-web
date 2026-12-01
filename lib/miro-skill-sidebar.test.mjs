import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
const { buildSkillSidebar } = await createJiti(import.meta.url).import('./miro-skill-sidebar.ts');
const { annotateSkillGrouping } = await createJiti(import.meta.url).import('./skill-grouping.ts');

function row(name, filePath, enabled = false, sourceInfo = { scope: 'project', source: 'auto' }) {
  const [rawSkill] = annotateSkillGrouping([{ name, filePath, sourceInfo }], { cwd: '/project', agentDir: '/global', homeDir: '/home' });
  return { kind: 'Skill', name, id: filePath, source: filePath, enabled, canToggle: true, rawSkill };
}
const project = '/project/.pi/skills';
const named = (node, label) => node.children.find(child => child.label === label);

test('nearest physical parents only: directory counts are flat and scope-owned skills remain direct', () => {
  const loose = row('loose', `${project}/work/loose.md`, true);
  const second = row('second', `${project}/work/second/SKILL.md`);
  const nested = row('code-review', `${project}/work/nested/code-review/SKILL.md`, true);
  const root = row('jy-image-video', `${project}/jy-image-video/SKILL.md`);
  const [section] = buildSkillSidebar([loose, second, nested, root, { ...loose, enabled: false }]);
  const scope = named(section, '本地技能');
  assert.equal(scope.sourceTitle, project);
  assert.deepEqual(section.leaves, []);
  assert.deepEqual(scope.leaves, [root]);
  assert.deepEqual(scope.children.map(node => node.label), ['work', 'nested']);
  assert.deepEqual(named(scope, 'work').leaves, [loose, second]);
  assert.deepEqual(named(scope, 'nested').leaves, [nested]);
  assert.equal(named(scope, 'nested').sourceTitle, `${project}/work/nested`);
  assert.deepEqual(named(scope, 'nested').children, []);
  assert.deepEqual(scope.skillDirectories, { total: 2, active: 1, partial: 1 });
  assert.equal(scope.stats.total, 4);
  assert.equal(scope.stats.active, 2);
});

test('same directory basename uses the shortest unique parent without merging or guessing categories', () => {
  const first = row('one', `${project}/one/common/review/one/SKILL.md`);
  const second = row('two', `${project}/two/common/review/two/SKILL.md`);
  const third = row('three', '/project/.agents/skills/unique/review/three/SKILL.md');
  const real = row('plain', `${project}/开发/plain.md`);
  const [scope] = buildSkillSidebar([first, second, third, real]);
  const dirs = scope.children.flatMap(source => source.children);
  assert.deepEqual(dirs.map(node => node.label).sort(), ['one/common/review', 'two/common/review', 'unique/review', '开发'].sort());
  assert.deepEqual(new Set(dirs.flatMap(node => node.leaves)), new Set([first, second, third, real]));
  assert.equal(new Set(dirs.map(node => node.id)).size, 4);
});

test('npm package uses package name, no package subdirectories; non-npm package uses nearest valid parent', () => {
  const npm = { scope: 'user', origin: 'package', source: 'npm:@fixture/suite@1.2.3', baseDir: '/unusual/install' };
  const git = { scope: 'user', origin: 'package', source: 'git:https://example.org/repo', baseDir: '/repo' };
  const main = row('main', '/unusual/install/skills/main/SKILL.md', true, npm);
  const vendor = row('vendor', '/unusual/install/vendor/skills/vendor/SKILL.md', true, npm);
  const direct = row('direct', '/repo/.pi/skills/direct/SKILL.md', false, git);
  const deeper = row('another', '/repo/vendor/original/skills/another/SKILL.md', false, git);
  const [global] = buildSkillSidebar([main, vendor, direct, deeper]);
  assert.deepEqual(global.leaves, [direct]);
  assert.deepEqual(named(global, '@fixture/suite').leaves, [main, vendor]);
  assert.deepEqual(named(global, 'original').leaves, [deeper]);
  assert.deepEqual(global.skillDirectories, { total: 1, active: 0, partial: 0 });
});

test('explicit path, loader scope, and inactive diagnostics retain identity without source guesses', () => {
  const explicit = row('explicit', '/extra/subject/explicit/SKILL.md', true, { scope: 'temporary' });
  const unannotated = row('legacy', '/extra/.pi/skills/legacy/SKILL.md');
  delete unannotated.rawSkill.grouping;
  unannotated.rawSkill.install = { skillsShUrl: 'https://skills.sh/example/legacy' };
  const stale = { ...explicit, inactive: 'shadowed', enabled: false };
  const inactive = { ...row('shadow', `${project}/shadow/SKILL.md`), inactive: 'shadowed' };
  const [scope, extra, dormant] = buildSkillSidebar([stale, explicit, unannotated, inactive]);
  assert.deepEqual(scope.leaves, [unannotated]);
  assert.deepEqual(named(extra, 'subject').leaves, [explicit]);
  assert.deepEqual(dormant.leaves, [inactive]);
  assert.equal(dormant.label, '未生效来源');
});
