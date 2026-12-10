import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
const { loadCapabilities, toggleCapability, planBatchToggleCapabilities } = await createJiti(import.meta.url, { alias: { '@': process.cwd() } }).import('./miro-project-capabilities.ts');

test('project-only agents and MCP reject inheritance while skill loading remains read-only', async t => {
  const writes = [];
  let off = false;
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    if (opts.body) { writes.push(JSON.parse(opts.body)); return Response.json({}); }
    return Response.json({
      '/api/plugins': { packages: [], standaloneExtensions: [] },
      '/api/skills': { skills: [
        { name: 'local', filePath: '/demo/.pi/skills/local/SKILL.md', grouping: { scope: 'project', kind: 'local' } },
        { name: 'shared', filePath: '/demo/.pi/skills/shared/SKILL.md', grouping: { scope: 'project', kind: 'local' } },
      ], diagnostics: [{ collision: { resourceType: 'skill', name: 'shared', winnerPath: '/demo/.pi/skills/shared/SKILL.md', loserPath: '/global/shared/SKILL.md' } }] },
      '/api/subagents/profiles': { profiles: [
        { name: 'Local', scope: 'project', enabled: true },
        { name: 'Shared', scope: 'project', enabled: true },
        { name: 'shared', scope: 'global', enabled: false },
      ] },
      '/api/mcp': { mcp: { available: true }, project: { trust: { trusted: true, decision: true } }, servers: [
        { name: 'local', scope: 'project', enabled: !off, projectEnabled: !off, variableReferences: [], commandFields: [], envNames: [], headerNames: [] },
      ] },
      '/api/miro/project-overrides': { skills: { local: !off }, agents: off ? { local: false } : {} },
    }[url.split('?')[0]]);
  });
  for (const flag of [false, true]) {
    off = flag;
    const rows = await loadCapabilities('/demo');
    const skill = rows.find(r => r.key === 'local' && r.kind === 'Skill');
    assert.equal(skill.enabled, true);
    assert.equal(skill.canToggle, false);
    await assert.rejects(toggleCapability('/demo', skill, off));
    const own = rows.filter(r => r.key.toLowerCase() === 'local' && r.kind !== 'Skill');
    assert.equal(own.length, 2);
    for (const r of own) {
      assert.equal(r.definition, true, r.kind);
      assert.equal(r.choice, off ? 'off' : 'on', r.kind);
      assert.equal(r.canReset, false, r.kind);
      assert.equal(r.original, null, r.kind);
      assert.equal(r.customization, 'project-only', r.kind);
      assert.equal(r.isProjectCustomized, true, r.kind);
      assert.equal(r.trusted, true, r.kind);
      assert.doesNotMatch(r.status, /继承|跟随/);
      await assert.rejects(toggleCapability('/demo', r, null));
    }
    assert.equal(planBatchToggleCapabilities('/demo', own, null).targets.length, 0);
    assert.equal(planBatchToggleCapabilities('/demo', own, !off).targets.length, 0);
    const shared = rows.filter(r => r.key.toLowerCase() === 'shared' && !r.inactive && r.kind !== 'Skill');
    assert.equal(shared.length, 1);
    for (const r of shared) {
      assert.equal(r.definition, false); assert.equal(r.choice, 'inherit');
      assert.equal(r.customization, r.kind === '子代理' ? 'role-forked' : 'inherited');
    }
    const mixed = planBatchToggleCapabilities('/demo', [...own, ...shared], null);
    assert.equal(mixed.targets.length, 0);
    assert.equal(mixed.skipped.unsupported, 2);
    await toggleCapability('/demo', own.find(r => r.kind === '子代理'), off);
    await toggleCapability('/demo', own.find(r => r.kind === 'MCP'), off);
  }
  assert.equal(writes.length, 4);
  assert.equal(writes[1].action, 'disable');
  assert.equal(writes[3].action, 'enable');
});
