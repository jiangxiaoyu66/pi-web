import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
const { loadCapabilities, toggleCapability, mcpDetail, planBatchToggleCapabilities, formatBatchConfirmMessage, formatBatchSkipped, batchToggleCapabilities } = await createJiti(import.meta.url, { alias: { '@': process.cwd() } }).import('./miro-project-capabilities.ts');

test('MCP detail exposes names but not literal credentials', () => {
  const context = { mcp: { available: true } };
  const server = { scope: 'global', enabled: true, envNames: ['TOKEN'], headerNames: ['Authorization'], variableReferences: [], commandFields: [], env: { TOKEN: 'private-env' }, headers: { Authorization: 'private-header' } };
  for (const target of [{ command: 'fixture', args: ['--token', 'private-token'] }, { url: 'https://fixture.test/path?token=private-token' }]) {
    const detail = mcpDetail({ ...server, ...target }, context);
    assert.doesNotMatch(JSON.stringify(detail), /private-(env|header|token)/);
    assert.deepEqual(detail.envNames, ['TOKEN']);
    assert.deepEqual(detail.headerNames, ['Authorization']);
  }
});

test('project summary counts names without collapsing their independently addressable sources', async t => {
  const { projectSummaryCounts } = await createJiti(import.meta.url).import('./miro-capability-stats.ts');
  let trusted = true, available = true;
  const servers = Array.from({ length: 16 }, (_, n) => ({ name: String(n), scope: 'global', enabled: true, projectEnabled: false,
    overriddenByProject: n < 3, shadowedByProject: n === 3, ...(n === 5 && { status: { origin: 'test', state: 'connected', toolCount: 2 } }) }));
  servers.push(...['enabled', 'enabled', 'exposure', null, null].map((key, n) => ({ scope: 'project', name: String(n === 4 ? 16 : n),
    enabled: n !== 1, projectEnabled: n === 0 || n === 3, ...(key && { override: { keys: [key] } }), ...(n === 4 && { invalidError: 'invalid' }) })));
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init?.method ?? 'GET', 'GET');
    const payload = { '/api/mcp': { mcp: { available }, project: { trust: { trusted, decision: trusted } }, servers: servers.map(s => ({ ...s, projectEnabled: trusted && s.projectEnabled, envNames: [], headerNames: [], variableReferences: [], commandFields: [] })) },
      '/api/plugins': { packages: [], standaloneExtensions: [] }, '/api/skills': { skills: [] }, '/api/subagents/profiles': { profiles: [] },
      '/api/miro/project-overrides': { skills: {}, agents: {} }, '/api/miro/project-role-fields': { roles: {} } };
    return Response.json(payload[url.split('?')[0]]);
  });
  const read = async () => (await loadCapabilities('/fixture')).filter(r => r.kind === 'MCP');
  const rows = await read();
  assert.deepEqual(rows.map(r => r.id), servers.filter(s => !(s.scope === 'global' && s.overriddenByProject)).map(s => `mcp:${s.scope}:${s.name}`));
  assert.deepEqual(projectSummaryCounts(rows.filter(r => r.rawMcp.scope === 'global')), { total: 13, active: 0 });
  assert.deepEqual(projectSummaryCounts(rows), { total: 17, active: 2 });
  const historical = rows.find(r => r.id === 'mcp:global:5');
  assert.equal(historical.enabled, false);
  assert.equal(historical.mcp.fileEnabled, true);
  assert.equal(historical.mcp.blockKey, 'projectMcp.noOptIn');
  assert.deepEqual(historical.mcp.history, { labelKey: 'mcp.state.connected', toolCount: 2 });
  const project = rows.filter(r => r.rawMcp.scope === 'project');
  assert.deepEqual(project.map(r => r.enabled), [true, false, false, true, false]);
  assert.equal(project[2].mcp.blockKey, 'projectMcp.noOptIn');
  assert.equal(project[4].mcp.blockKey, 'mcp.state.invalid');
  available = false; assert.equal(projectSummaryCounts(await read()).active, 0);
  available = true; trusted = false; assert.equal(projectSummaryCounts(await read()).active, 0);
});

test('choices reflect trusted winners, not just saved flags or shadowed sources', async t => {
  let trusted = true;
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.body) { writes.push(JSON.parse(options.body)); return Response.json({}); }
    const path = url.split('?')[0];
    return Response.json({
      '/api/plugins': { packages: [], standaloneExtensions: [] },
      '/api/skills': { skills: [{ name: 'guide', filePath: '/skills/guide', disableModelInvocation: true }], diagnostics: [{ collision: { resourceType: 'skill', name: 'guide', winnerPath: '/skills/guide', loserPath: '/project/guide' } }] },
      '/api/subagents/profiles': { profiles: ['global', 'project'].map(scope => ({ name: 'Review', scope, enabled: true })) },
      '/api/mcp': { mcp: { available: true }, project: { trust: { trusted, decision: trusted } }, servers: [
        { name: 'index', scope: 'global', enabled: false, overriddenByProject: true },
        { name: 'index', scope: 'project', enabled: true, projectEnabled: true, override: { keys: ['enabled'] } },
      ].map(s => ({ variableReferences: [], commandFields: [], envNames: [], headerNames: [], ...s })) },
      '/api/miro/project-overrides': { skills: { guide: true }, agents: { Review: false } },
    }[path]);
  });
  const rows = await loadCapabilities('/demo');
  const skill = rows.find(r => r.id === 'skill:/skills/guide');
  const role = rows.find(r => r.profile?.scope === 'project');
  const server = rows.find(r => r.kind === 'MCP' && r.id.startsWith('mcp:project:'));
  assert.deepEqual(rows.filter(r => r.inactive === 'shadowed').map(r => r.kind), ['Skill', '子代理']);
  assert.equal(rows.find(r => r.id === 'skill:/project/guide').original, null);
  assert.equal(role.original, true);
  assert.equal(server.original, false);
  assert.equal(server.enabled, true);
  assert.equal(server.canToggle, true);
  assert.equal(server.canReset, true);
  assert.equal(server.inactive, undefined);
  assert.equal(server.rawMcp.scope, 'project'); // Connection tests use the effective merged entry.
  assert.equal(rows.filter(r => r.kind === 'MCP').length, 1);
  assert.match(skill.status, /已加载.*仅手动/);
  assert.equal(skill.enabled, true);
  assert.equal(role.profile.scope, 'project');
  assert.equal(role.choice, 'off');
  assert.equal(server.choice, 'on');
  await assert.rejects(toggleCapability('/other', server, false));
  await toggleCapability('/demo', server, null);
  assert.deepEqual(writes, [{ cwd: '/demo', name: 'index', action: 'set-in-project', enabled: null }]);
  trusted = false;
  const untrusted = await loadCapabilities('/demo');
  const inherited = untrusted.find(r => r.id === skill.id);
  const fallback = untrusted.find(r => r.profile?.scope === 'global');
  const global = untrusted.find(r => r.id === 'mcp:global:index');
  const ignored = untrusted.find(r => r.id === server.id);
  assert.equal(untrusted.find(r => r.id === role.id).inactive, 'untrusted');
  assert.match(inherited.status, /已加载.*仅手动/);
  assert.equal(fallback.profile.scope, 'global');
  assert.equal(fallback.enabled, false);
  assert.equal(global.enabled, false);
  assert.match(ignored.status, /未加载/);
});

test('sparse MCP overrides have one actionable category row; full replacements retain inactive sources', async t => {
  const { buildCapabilityTree } = await createJiti(import.meta.url).import('./miro-capability-tree.ts');
  let trusted = true;
  const servers = [
    { name: 'off', scope: 'global', enabled: true, overriddenByProject: true },
    { name: 'off', scope: 'project', enabled: false, projectEnabled: false, override: { keys: ['enabled'] } },
    { name: 'replace', scope: 'global', enabled: true, shadowedByProject: true },
    { name: 'replace', scope: 'project', enabled: true, projectEnabled: true },
    { name: 'invalid', scope: 'global', enabled: true },
    { name: 'invalid', scope: 'project', override: { keys: ['enabled'] }, invalidError: 'invalid' },
  ];
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options?.body) { writes.push(JSON.parse(options.body)); return Response.json({}); }
    return Response.json({
      '/api/mcp': { mcp: { available: true }, project: { trust: { trusted, decision: trusted } }, servers: servers.map(s => ({ envNames: [], headerNames: [], variableReferences: [], commandFields: [], ...s })) },
      '/api/plugins': { packages: [], standaloneExtensions: [] }, '/api/skills': { skills: [] }, '/api/subagents/profiles': { profiles: [] },
      '/api/miro/project-overrides': { skills: {}, agents: {} }, '/api/miro/project-role-fields': { roles: {} },
    }[url.split('?')[0]]);
  });
  const rows = await loadCapabilities('/demo');
  const off = rows.filter(r => r.key === 'off');
  assert.equal(off.length, 1);
  assert.equal(off[0].enabled, false);
  assert.equal(off[0].canToggle, true);
  assert.equal(off[0].canReset, true);
  assert.equal(off[0].mcp.blockKey, undefined);
  const groups = buildCapabilityTree('MCP', rows);
  assert.ok(groups.filter(g => g.label !== '未生效来源').some(g => g.leaves.includes(off[0])));
  assert.deepEqual(groups.find(g => g.label === '未生效来源').leaves.map(r => r.id), ['mcp:global:replace']);
  assert.equal(rows.find(r => r.id === 'mcp:project:replace').definition, true);
  assert.equal(rows.filter(r => r.key === 'invalid').length, 2);
  await toggleCapability('/demo', off[0], true);
  assert.deepEqual(writes, [{ cwd: '/demo', name: 'off', action: 'set-in-project', enabled: true }]);
  trusted = false;
  const untrusted = (await loadCapabilities('/demo')).filter(r => r.key === 'off');
  assert.equal(untrusted.length, 2);
  assert.equal(untrusted.find(r => r.rawMcp.scope === 'project').inactive, 'untrusted');
});

test('single-project batch serializes writes, deduplicates eligible rows and continues after a failure', async t => {
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    writes.push(body);
    return body.name === 'fail' ? Response.json({ error: 'fixture rejected' }, { status: 409 }) : Response.json({});
  });
  const row = (key, extra = {}) => ({ id: key, source: `/fixture/${key}`, key, name: key, cwd: '/fixture', kind: 'Skill', choice: 'inherit', canToggle: true, canReset: false, ...extra });
  const report = await batchToggleCapabilities('/fixture', [row('one', { inactive: 'shadowed' }), row('one'), row('one'), row('fail'), row('done', { choice: 'off' }), row('foreign', { cwd: '/other' }), row('later')], false);
  assert.deepEqual(writes.map(({ cwd, name, enabled }) => [cwd, name, enabled]), [['/fixture', 'one', false], ['/fixture', 'fail', false], ['/fixture', 'later', false]]);
  assert.deepEqual(report, { updated: 2, skipped: { duplicate: 1, unsupported: 2, unchanged: 1 }, failures: [{ id: 'fail', name: 'fail', source: '/fixture/fail', error: 'fixture rejected' }] });
  writes.length = 0;
  const reset = await batchToggleCapabilities('/fixture', [row('one'), row('later', { choice: 'off', canReset: true }), row('definition', { kind: 'MCP', choice: 'on', definition: true })], null);
  assert.equal(reset.updated, 1);
  assert.deepEqual(reset.skipped, { duplicate: 0, unsupported: 1, unchanged: 1 });
  assert.deepEqual(writes, [{ cwd: '/fixture', name: 'later', kind: 'skills', enabled: null }]);
  writes.length = 0;
  const mixed = await batchToggleCapabilities('/fixture', [row('Alpha', { kind: '子代理' }), row('ALPHA', { kind: '子代理' }), row('Alpha'), row('ALPHA'), row('readonly', { canToggle: false, choice: 'on' })], true);
  assert.equal(mixed.updated, 3);
  assert.deepEqual(mixed.skipped, { duplicate: 1, unsupported: 1, unchanged: 0 });
  assert.deepEqual(writes.map(({kind, name}) => [kind, name]), [['agents', 'alpha'], ['skills', 'Alpha'], ['skills', 'ALPHA']]);
});

test('batch confirm and skip summaries only mention actual changes and non-zero skips', () => {
  const row = (key, extra = {}) => ({ id: key, source: `/fixture/${key}`, key, name: key, cwd: '/fixture', kind: 'Skill', choice: 'inherit', canToggle: true, canReset: false, ...extra });
  const cleanPlan = planBatchToggleCapabilities('/fixture', [row('a'), row('b'), row('c')], false);
  assert.equal(cleanPlan.targets.length, 3);
  assert.equal(formatBatchConfirmMessage('项目', false, cleanPlan), '在本项目停用「项目」组内的 3 项能力？（不影响其他项目）');
  assert.equal(formatBatchSkipped(cleanPlan.skipped), '');

  const partialPlan = planBatchToggleCapabilities('/fixture', [row('a'), row('b', { choice: 'off' }), row('c', { inactive: 'shadowed' }), row('a')], false);
  assert.equal(partialPlan.targets.length, 1);
  assert.equal(formatBatchConfirmMessage('项目', false, partialPlan, true), '在本项目停用「项目」组内当前匹配的 1 项能力？（不影响其他项目；另 1 项已停用、1 项不适用此操作，将跳过）');
  assert.equal(formatBatchSkipped(partialPlan.skipped), '无变化 1 / 不适用 1 / 重复 1');

  const inheritPlan = planBatchToggleCapabilities('/fixture', [row('a', { choice: 'off', canReset: true }), row('def', { kind: 'MCP', choice: 'on', definition: true })], null);
  assert.equal(formatBatchConfirmMessage('项目', null, inheritPlan), '将「项目」组内的 1 项能力在本项目恢复为「跟随上级」？（不影响其他项目；另 1 项不适用此操作，将跳过）');
  assert.equal(formatBatchSkipped(inheritPlan.skipped), '不适用 1');
});


test('plugin groups and enabled counts use the same catalog flags as Settings, never runtime observations', async t => {
  const { computeStats, buildCapabilityTree, filterCapabilityRows } = await createJiti(import.meta.url).import('./miro-capability-tree.ts');
  const { PLUGIN_PACKAGE_SCOPES, pluginPackageEnabled, pluginExtensionEnabled } = await createJiti(import.meta.url).import('./plugin-sidebar-model.ts');
  const packages = [
    { source: 'missing', scope: 'global', disabled: false, status: 'missing', resources: [] },
    { source: 'filtered', scope: 'global', disabled: false, filtered: true, status: 'installed', resources: [] },
    { source: 'disabled', scope: 'global', disabled: true, status: 'disabled', resources: [{ runtimeLoaded: true }] },
    { source: 'legacy', scope: 'project', disabled: false, status: 'loaded', resources: [] },
  ];
  const standaloneExtensions = [
    { name: 'ext-on', scope: 'global', enabled: true, runtimeLoaded: false, path: '/ext/on.ts' },
    { name: 'ext-off', scope: 'project', enabled: false, runtimeLoaded: true, path: '/ext/off.ts' },
  ];
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    return Response.json({
      '/api/skills': { skills: [] }, '/api/subagents/profiles': { profiles: [] },
      '/api/mcp': { servers: [], mcp: { available: true }, project: { trust: { trusted: true, decision: true } } },
      '/api/plugins': { projectResourcesLoaded: true, packages, standaloneExtensions },
      '/api/miro/project-overrides': { skills: {}, agents: {} }, '/api/miro/project-role-fields': { roles: {} },
    }[url.split('?')[0]]);
  });
  const rows = (await loadCapabilities('/demo')).filter(row => row.kind === '插件');
  assert.ok(calls.includes('/api/plugins?cwd=%2Fdemo'));
  const groups = buildCapabilityTree('插件', rows);
  assert.deepEqual(groups.map(group => group.leaves.map(row => row.name)), [standaloneExtensions.map(ext => ext.name),
    ...PLUGIN_PACKAGE_SCOPES.map(scope => packages.filter(pkg => pkg.scope === scope).map(pkg => pkg.source))]);
  const enabledNames = [...packages.filter(pluginPackageEnabled).map(pkg => pkg.source), ...standaloneExtensions.filter(pluginExtensionEnabled).map(ext => ext.name)];
  assert.equal(computeStats(rows).active, enabledNames.length);
  assert.deepEqual(filterCapabilityRows(rows, { kind: '插件', filter: 'active', query: '' }).map(row => row.name), enabledNames);
  assert.ok(rows.every(row => !row.canToggle && !row.canReset && !row.isProjectCustomized));
  await assert.rejects(toggleCapability('/demo', rows.find(row => row.name === 'legacy'), false));
});

test('snapshot preserves manual-only inheritance, trusted tri-state writes and customization precedence', async t => {
  const { loadProjectCapabilitiesSnapshot } = await createJiti(import.meta.url).import('./miro-project-capabilities.ts');
  let trusted = true, roleFailure = false;
  const writes = [], calls = [];
  const skill = (name, manual, scope = 'global') => ({ name, filePath: `/skills/${name}`, disableModelInvocation: manual, grouping: { scope, kind: 'local' } });
  const profiles = [
    { name: 'tuned', scope: 'builtin', enabled: true },
    { name: 'blocked', scope: 'global', enabled: true },
    { name: 'forced', scope: 'global', enabled: false },
    { name: 'fork', scope: 'project', enabled: true },
    { name: 'fork', scope: 'global', enabled: true },
    { name: 'own', scope: 'project', enabled: true },
  ];
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    if (opts.body) { writes.push(JSON.parse(opts.body)); return Response.json({}); }
    const path = url.split('?')[0]; calls.push(path);
    if (path.endsWith('project-role-fields') && roleFailure) return Response.json({}, { status: 403 });
    return Response.json({
      '/api/skills': { skills: [skill('manual', true), skill('automatic', false), skill('forced', true), skill('blocked', false), skill('local', true, 'project')] },
      '/api/subagents/profiles': { profiles },
      '/api/mcp': { servers: [], mcp: { available: true }, project: { trust: { trusted, decision: trusted } } },
      '/api/plugins': { packages: [], standaloneExtensions: [] },
      '/api/miro/project-overrides': { skills: { forced: true, blocked: false }, agents: { blocked: false, forced: true } },
      '/api/miro/project-role-fields': { roles: { tuned: { model: 'demo', tools: [] }, blocked: { thinking: 'high' }, forced: { mcp: 'off' } } },
    }[path]);
  });
  const snapshot = await loadProjectCapabilitiesSnapshot('/demo');
  const find = (kind, key) => snapshot.rows.find(r => r.kind === kind && r.key === key && !r.inactive);
  assert.equal(snapshot.trusted, true);
  assert.deepEqual(snapshot.skills, snapshot.rows.filter(r => r.kind === 'Skill').map(r => r.rawSkill));
  const manual = find('Skill', 'manual');
  assert.deepEqual([manual.enabled, manual.original, manual.originalManual, manual.choice, manual.customization], [true, null, true, 'inherit', 'inherited']);
  assert.equal(find('Skill', 'automatic').enabled, true);
  for (const key of ['forced', 'blocked', 'local']) assert.deepEqual([find('Skill', key).enabled, find('Skill', key).original, find('Skill', key).customization], [true, null, 'inherited']);
  for (const [key, customization] of Object.entries({ tuned: 'role-tuned', blocked: 'blocked', forced: 'forced-on', fork: 'role-forked', own: 'project-only' })) {
    assert.equal(find('子代理', key).customization, customization);
  }
  assert.deepEqual(find('子代理', 'tuned').roleFieldKeys, ['model', 'tools']);
  assert.equal(find('子代理', 'forced').hasRoleFieldOverrides, true);
  assert.equal(snapshot.rows.find(r => r.profile?.scope === 'global' && r.key === 'fork').isProjectCustomized, false);
  assert.deepEqual(snapshot.summary, { projectOnly: 1, overridden: 4, totalCustomized: 5 });
  assert.equal(calls.filter(path => path.endsWith('project-role-fields')).length, 1);
  await assert.rejects(toggleCapability('/demo', manual, true));
  await assert.rejects(toggleCapability('/demo', manual, false));
  await assert.rejects(toggleCapability('/demo', find('Skill', 'forced'), null));
  assert.deepEqual(writes, []);
  roleFailure = true;
  assert.equal((await loadProjectCapabilitiesSnapshot('/demo')).rows.find(r => r.key === 'tuned').customization, 'inherited');
  trusted = false;
  const untrusted = await loadProjectCapabilitiesSnapshot('/demo');
  assert.equal(untrusted.rows.find(r => r.kind === 'Skill' && r.key === 'forced').enabled, true);
  assert.equal(untrusted.rows.some(r => r.isProjectCustomized && r.kind === '子代理'), false);
});
