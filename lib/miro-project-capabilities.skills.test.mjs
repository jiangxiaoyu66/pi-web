import test from 'node:test';
import assert from 'node:assert/strict';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { alias: { '@': process.cwd() }, tsconfigPaths: true });
const { loadProjectCapabilitiesSnapshot, toggleCapability, planBatchToggleCapabilities } = await jiti.import('./miro-project-capabilities.ts');
const capabilities = await jiti.import('./miro-project-capabilities.ts');

const skill = (name, extra = {}) => ({
  name, filePath: `/work/app/.pi/skills/${name}/SKILL.md`, baseDir: `/work/app/.pi/skills/${name}`, description: `${name} d`,
  sourceInfo: { kind: 'skill', source: 'pi', scope: 'project', provider: 'local' }, ...extra,
});
const globalSkill = (name, extra = {}) => ({
  name, filePath: `/home/u/.pi/agent/skills/${name}/SKILL.md`, baseDir: `/home/u/.pi/agent/skills/${name}`, description: `${name} d`,
  sourceInfo: { kind: 'skill', source: 'pi', scope: 'user', provider: 'local' }, ...extra,
});
const pluginSkill = (name) => ({
  name, filePath: `/home/u/.pi/agent/git/x/skills/${name}/SKILL.md`, baseDir: `/home/u/.pi/agent/git/x/skills/${name}`, description: `${name} d`,
  sourceInfo: { kind: 'skill', source: 'package:x', scope: 'user', provider: 'package' }, grouping: { kind: 'plugin', scope: 'global', sourceLabel: 'x' },
});

/** Snapshot with the API stubbed: what the dialog would show for a trusted folder. */
async function snapshot({ overrides, trusted = true, skills = [], diagnostics = [], excluded }) {
  globalThis.fetch = async (url) => {
    const body = url.startsWith('/api/skills?') ? { skills, diagnostics, ...(excluded ? { excluded } : {}) }
      : url.startsWith('/api/subagents/profiles?') ? { profiles: [] }
      : url.startsWith('/api/mcp?') ? { servers: [], mcp: { available: false }, project: { trust: { decision: trusted, trusted } } }
      : url.startsWith('/api/miro/project-overrides?') ? overrides
      : url.startsWith('/api/plugins?') ? { packages: [], standaloneExtensions: [] }
      : url.startsWith('/api/miro/project-role-fields?') ? { roles: {} }
      : (() => { throw new Error(`unexpected fetch ${url}`); })();
    return { ok: true, json: async () => body };
  };
  try { return await loadProjectCapabilitiesSnapshot('/work/app'); } finally { delete globalThis.fetch; }
}

test('raw skill catalog retains manual-only facts and does not use legacy toggle API', async () => {
  const { rows } = await snapshot({
    // A legacy private switch is on disk: a manual-only one "on", a normal one "off".
    overrides: { skills: { 'p-manual': true, 'p-normal': false }, agents: {} },
    skills: [skill('p-normal'), skill('p-manual', { disableModelInvocation: true }), globalSkill('g-normal'), pluginSkill('pkg-skill')],
  });
  const byName = Object.fromEntries(rows.filter(row => row.kind === 'Skill').map(row => [row.name, row]));
  assert.deepEqual(Object.keys(byName).sort(), ['g-normal', 'p-manual', 'p-normal', 'pkg-skill']);
  for (const [name, row] of Object.entries(byName)) {
    assert.equal(row.canToggle, false, `${name}: no project switch`);
    assert.equal(row.canReset, false);
    assert.equal(row.choice, 'inherit');
    assert.equal(row.original, null);
    assert.equal(row.skillBlocked, false, 'nothing on the web side blocks a skill');
    assert.equal(row.customization, 'inherited', 'not counted as a project customization');
    assert.equal(row.isProjectCustomized, false);
    await assert.rejects(toggleCapability('/work/app', row, true), /不支持/);
    await assert.rejects(toggleCapability('/work/app', row, null), /不支持/);
  }
  // Loaded state follows the SDK record, not the legacy file.
  assert.equal(byName['p-normal'].enabled, true, 'legacy false does not disable it');
  assert.match(byName['p-normal'].status, /^已加载 · 模型可见/);
  assert.equal(byName['p-manual'].enabled, true, 'manual-only skills are loaded without changing invocation permission');
  assert.equal(byName['p-manual'].manualOnly, true);
  assert.match(byName['p-manual'].status, /^已加载 · 仅手动调用（\/skill:p-manual）/);
  assert.equal(byName['g-normal'].originalManual, false);
  // The official place to change each one is named.
  assert.equal(byName['p-normal'].skill.configPath, '.pi/settings.json（skills）');
  assert.equal(byName['p-manual'].skill.configPath, '.pi/settings.json（skills）');
  assert.equal(byName['g-normal'].skill.configPath, '~/.pi/agent/settings.json（skills）');
  assert.match(byName['pkg-skill'].skill.configPath, /^x（全局或项目 settings\.json 的 packages 过滤）$/);
  assert.match(byName['pkg-skill'].status, /插件包 · x$/);
});

test('an untrusted folder shows the same skill facts; trust changes nothing on the web side', async () => {
  const skills = [skill('p-normal'), skill('p-manual', { disableModelInvocation: true })];
  const trusted = await snapshot({ overrides: { skills: {}, agents: {} }, trusted: true, skills });
  const untrusted = await snapshot({ overrides: { skills: {}, agents: {} }, trusted: false, skills });
  const facts = snap => snap.rows.filter(row => row.kind === 'Skill').map(row => [row.name, row.enabled, row.canToggle, row.status]);
  assert.deepEqual(facts(untrusted), facts(trusted));
});

test('shadowed skill collisions stay inactive and unswitchable', async () => {
  const { rows } = await snapshot({
    overrides: { skills: {}, agents: {} },
    skills: [skill('dup')],
    diagnostics: [{ severity: 'warning', message: 'x', collision: { resourceType: 'skill', name: 'dup', winnerPath: '/work/app/.pi/skills/dup/SKILL.md', loserPath: '/home/u/.pi/agent/skills/dup/SKILL.md', loserSource: 'user' } }],
  });
  const shadowed = rows.find(row => row.kind === 'Skill' && row.inactive === 'shadowed');
  assert.ok(shadowed);
  assert.equal(shadowed.canToggle, false);
  assert.equal(shadowed.enabled, false);
  assert.match(shadowed.status, /^被遮蔽/);
});

test('legacy capability batch planner excludes skills; sidebar uses project-skills API instead', async () => {
  const { rows } = await snapshot({ overrides: { skills: { x: false }, agents: {} }, skills: [skill('x')] });
  for (const enabled of [true, false, null]) {
    // An agent in the opposite state is a target for each action; the skill never is.
    const agent = { id: 'agent:global:g', key: 'g', kind: '子代理', cwd: '/work/app', name: 'g', enabled: enabled !== true, canToggle: true, canReset: enabled === null, choice: enabled === null ? 'off' : 'inherit', inactive: undefined };
    const plan = planBatchToggleCapabilities('/work/app', [...rows.filter(row => row.kind === 'Skill'), agent], enabled);
    assert.deepEqual(plan.targets, [agent], `enabled=${enabled}: only the agent is a target`);
    assert.equal(plan.skipped.unsupported, 1, 'the skill is unsupported, not a target');
  }
  const report = await capabilities.batchToggleCapabilities('/work/app', [...rows.filter(row => row.kind === 'Skill')], true);
  assert.deepEqual(report, { updated: 0, skipped: { duplicate: 0, unsupported: 1, unchanged: 0 }, failures: [] });
});

test('an API response without `excluded` keeps the panel exactly as before (additive field)', async () => {
  const { rows } = await snapshot({ overrides: { skills: {}, agents: {} }, skills: [skill('p-on')] });
  assert.deepEqual(rows.filter(row => row.kind === 'Skill').map(row => [row.name, row.enabled, row.excluded]), [['p-on', true, undefined]]);
});

test('excluded skills retain SDK facts and config path; legacy toggle API refuses them', async () => {
  const excludedSkill = (name, source, scope, extra = {}) => ({ ...skill(name), ...({ ...skill(name), filePath: `/elsewhere/${name}/SKILL.md` }), excluded: { source, scope }, ...extra });
  const { rows } = await snapshot({
    overrides: { skills: { 'x-a': true }, agents: {} }, // a stale private switch means nothing here
    skills: [skill('p-on'), skill('p-manual', { disableModelInvocation: true })],
    excluded: [
      excludedSkill('x-a', 'npm:@x/excluded', 'project'),
      excludedSkill('g-off', 'local', 'project', { disableModelInvocation: true }),
      excludedSkill('u-off', 'auto', 'user'),
    ],
  });
  const skills = rows.filter(row => row.kind === 'Skill');
  const by = Object.fromEntries(skills.map(row => [row.name, row]));
  assert.deepEqual(skills.map(row => [row.name, row.excluded ? 'excluded' : row.manualOnly ? 'manual' : 'enabled']), [['p-on', 'enabled'], ['p-manual', 'manual'], ['x-a', 'excluded'], ['g-off', 'excluded'], ['u-off', 'excluded']]);
  for (const name of ['x-a', 'g-off', 'u-off']) {
    const row = by[name];
    assert.equal(row.enabled, false); assert.equal(row.canToggle, false); assert.equal(row.canReset, false); assert.equal(row.inactive, undefined);
    assert.deepEqual(row.skill.excluded, row.excluded);
    await assert.rejects(capabilities.toggleCapability('/work/app', row, true), /不支持/);
  }
  assert.equal(by['x-a'].skill.configPath, '.pi/settings.json（packages 条目的 skills 过滤）');
  assert.equal(by['g-off'].skill.configPath, '.pi/settings.json（skills 过滤）');
  assert.equal(by['u-off'].skill.configPath, '~/.pi/agent/settings.json（skills 过滤）');
  assert.match(by['g-off'].status, /排除优先/, 'a manual-only skill that is excluded says which state wins');
  assert.match(by['x-a'].status, /被 Pi 配置排除（不加载、模型不可见）/);
  assert.equal(by['x-a'].isProjectCustomized, false, 'Pi\'s exclusion is not a pi-web project customization');
});
