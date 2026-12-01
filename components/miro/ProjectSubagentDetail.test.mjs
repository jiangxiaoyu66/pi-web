import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createJiti } from 'jiti';
import { fromHtml } from 'hast-util-from-html';
import { visit } from 'unist-util-visit';

function text(node) {
  return node.type === 'text' ? node.value : (node.children ?? []).map(text).join('');
}

registerHooks({ load(url, context, next) {
  return url.endsWith('.module.css') ? { format: 'module', shortCircuit: true, source: 'export default new Proxy({}, {get: (_, key) => String(key)});' } : next(url, context);
} });
const jiti = createJiti(import.meta.url, { jsx: { runtime: 'automatic' }, tsconfigPaths: true });
const { createElement: h } = await jiti.import('react');
const { renderToStaticMarkup: render } = await jiti.import('react-dom/server');
const { ProjectSubagentDetail, ProjectSubagentCreateForm, validateProjectRoleName, projectRoleDetailMode, newProjectRole, projectRolePayload, projectRoleCopyPayload } = await jiti.import('./ProjectSubagentDetail.tsx');
const profile = { ...newProjectRole(), name: 'explore', displayName: '探索助手', systemPrompt: '<script>not executable</script>', scope: 'builtin', filePath: '/global/explore.md' };
function detail(p = {}) {
  return render(h(ProjectSubagentDetail, { cwd: '/project', profile, trusted: true, editable: true, onMutated() {}, ...p }));
}

for (const scope of ['builtin', 'global', 'workspace']) {
  test(`${scope}: sparse editor is primary; only compact derivation lives in collapsed advanced area`, () => {
    assert.equal(projectRoleDetailMode({ scope }), 'sparse');
    const html = detail({ profile: { ...profile, scope } });
    assert.match(html, /data-mode="sparse"/);
    assert.match(html, /保存微调/);
    assert.match(html, /<details><summary>高级：/);
    assert.match(html, /\.pi\/agents\/explore.md/);
    assert.match(html, /不再跟随全局提示词同步/);
    assert.match(html, /&lt;script&gt;not executable&lt;\/script&gt;/);
    assert.doesNotMatch(html, /保存项目角色|显示名称|data-mode="complete"|<details open/);
  });
}

// Exercise both editor paths through the detail entry point. Scope assertions to the
// panel named by each tab so a flat list (or a field moved to another tab) fails.
for (const scope of ['global', 'project']) {
  test(`${scope}: role settings expose five linked panels with model permissions grouped together`, () => {
    const root = fromHtml(detail({ profile: { ...profile, scope }, sourceInfo: h('code', null, '/source/role.md') }), { fragment: true });
    const elements = [];
    visit(root, 'element', node => { elements.push(node); });
    const byRole = role => elements.filter(node => node.properties.role === role);
    const tabs = byRole('tab');
    const panels = byRole('tabpanel');
    const groups = [
      ['系统提示词', scope === 'project' ? ['显示名称', '角色说明', '系统提示词', '本项目专属角色'] : ['高级：', '角色说明', '系统提示词']],
      ['模型', ['模型', '思考强度', '工具权限', '代码模式']],
      ['技能', ['加载技能', '指定技能']],
      ['MCP', ['连接 MCP']],
      ['扩展', ['加载扩展']],
    ];
    assert.equal(tabs.length, groups.length);
    assert.equal(panels.length, groups.length);
    for (const [name, labels] of groups) {
      const tab = tabs.find(node => text(node).split('/')[0].trim() === name);
      assert.ok(tab, `missing ${name} tab`);
      const panel = panels.find(node => tab.properties.ariaControls?.includes(node.properties.id));
      assert.ok(panel, `missing panel controlled by ${name}`);
      assert.deepEqual(panel.properties.ariaLabelledBy, [tab.properties.id]);
      assert.equal(tab.properties.ariaSelected, String(name === '系统提示词'));
      assert.equal(Boolean(panel.properties.hidden), name !== '系统提示词');
      for (const label of labels) assert.ok(text(panel).includes(label), `${name} must contain ${label}`);
      if (name !== '系统提示词') assert.doesNotMatch(text(panel), /角色说明|显示名称|高级：|本项目专属角色|\/source\/role.md/);
      else {
        assert.ok(text(panel).includes('/source/role.md'));
        assert.doesNotMatch(text(panel), /加载技能|指定技能|连接 MCP|MCP 服务器/);
      }
    }
  });
}

for (const hasParentSource of [false, true]) {
  test(`project complete editor is exclusive, with ${hasParentSource ? 'forked' : 'project-only'} notice`, () => {
    const html = detail({ profile: { ...profile, scope: 'project' }, hasParentSource });
    assert.match(html, /data-mode="complete"/);
    assert.match(html, /保存项目角色/);
    for (const label of ['显示名称', '角色说明', '系统提示词', '工具权限', '加载技能', '指定技能', '连接 MCP', '模型', '思考强度']) assert.ok(html.includes(label));
    assert.doesNotMatch(html, /保存微调|查看生成的稀疏覆盖 JSON|高级：|data-mode="sparse"/);
    assert.match(html, hasParentSource ? /删除项目副本并恢复继承/ : /本项目专属角色/);
    assert.match(html, hasParentSource ? /不再同步全局更新/ : /projectOnly/);
    // The destructive request requires opening the explicit second confirmation step.
    assert.doesNotMatch(html, /确认删除<\/button>/);
  });
}

for (const restrictions of [{ trusted: false }, { inactive: 'shadowed' }, { inactive: 'untrusted' }]) {
  test(`inactive inherited source never mounts sparse API consumer: ${JSON.stringify(restrictions)}`, () => {
    const html = detail(restrictions);
    assert.doesNotMatch(html, /保存微调|<form|高级：/);
    assert.match(html, /不能/);
  });
}

for (const restrictions of [{ trusted: false }, { editable: false }, { busy: true }, { inactive: 'shadowed' }]) {
  test(`complete form and deletion disabled under ${JSON.stringify(restrictions)}`, () => {
    const html = detail({ profile: { ...profile, scope: 'project' }, ...restrictions });
    assert.match(html, /<fieldset[^>]* disabled=""/);
    assert.match(html, /<button type="button" disabled="">删除角色/);
  });
}

test('derivation and creation payloads are project-only, create-only and omit source metadata', () => {
  const payload = projectRolePayload('/project', { ...profile, skills: [], extensionTools: ['ext:custom'], color: 'violet' });
  assert.equal(payload.cwd, '/project');
  assert.equal(payload.scope, 'project');
  assert.equal(payload.createOnly, true);
  assert.equal(Object.hasOwn(payload, 'expectedProjectProfile'), false);
  assert.equal(Object.hasOwn(payload.profile, 'scope'), false);
  assert.equal(Object.hasOwn(payload.profile, 'filePath'), false);
  assert.deepEqual(payload.profile.skills, []);
  assert.deepEqual(payload.profile.extensionTools, ['ext:custom']);
  assert.equal(payload.profile.color, 'violet');
});

test('copy rereads saved tab settings and ignores stale non-prompt draft fields', async () => {
  const previousFetch = globalThis.fetch;
  let saved = { model: 'provider/current', thinking: 'high', codemode: 'on', tools: ['read', 'write', 'ext:custom'], loadSkills: false, skills: [], mcp: 'on', mcpServers: [], loadExtensions: true, extensions: ['custom'] };
  globalThis.fetch = async url => {
    assert.match(String(url), /project-role-fields\?cwd=%2Fproject&name=explore/);
    return { ok: true, json: async () => ({ fields: saved }) };
  };
  try {
    const source = { ...profile, disallowedTools: ['write'], color: 'violet' };
    const draft = { ...source, description: 'new description', systemPrompt: 'new prompt', model: 'stale', skills: ['stale'], mcp: 'off' };
    const payload = await projectRoleCopyPayload('/project', source, draft);
    assert.equal(payload.createOnly, true);
    for (const [key, value] of Object.entries(saved)) {
      if (key !== 'tools') assert.deepEqual(payload.profile[key], value);
    }
    assert.deepEqual(payload.profile.tools, ['read']);
    assert.deepEqual(payload.profile.extensionTools, ['ext:custom']);
    assert.equal(payload.profile.description, 'new description');
    assert.equal(payload.profile.systemPrompt, 'new prompt');
    assert.equal(payload.profile.color, 'violet');
    saved = {};
    const reset = await projectRoleCopyPayload('/project', source, draft);
    assert.equal(reset.profile.model, source.model);
    assert.equal(reset.profile.skills, source.skills);
    globalThis.fetch = async () => ({ ok: false, json: async () => ({ error: 'read failed' }) });
    await assert.rejects(projectRoleCopyPayload('/project', source, draft), /read failed/);
  } finally { globalThis.fetch = previousFetch; }
});

test('complete save carries exact original profile for optimistic concurrency, not the modified draft', () => {
  const original = { ...profile, scope: 'project', filePath: '/project/.pi/agents/explore.md' };
  const draft = { ...original, description: 'changed', loadSkills: false };
  const payload = projectRolePayload('/project', draft, original);
  assert.equal(Object.hasOwn(payload, 'createOnly'), false);
  assert.deepEqual(payload.expectedProjectProfile, original);
  assert.equal(payload.profile.description, 'changed');
  assert.equal(payload.expectedProjectProfile.description, '');
  assert.equal(payload.profile.loadSkills, false);
});

for (const field of ['skills', 'mcpServers']) {
  test(`complete role payload distinguishes ${field} defaults, explicit empty list, and reset`, () => {
    const project = { ...profile, scope: 'project' };
    assert.equal(Object.hasOwn(projectRolePayload('/project', project).profile, field), false);
    assert.deepEqual(projectRolePayload('/project', { ...project, [field]: [] }).profile[field], []);
    const original = { ...project, [field]: ['fixture'] };
    assert.equal(projectRolePayload('/project', project, original).profile[field], null);
  });
}

for (const name of ['agent', 'my-agent', 'a.b_2', 'Agent-1', 'a'.repeat(180)]) {
  test(`valid new project role ID: ${name.slice(0, 30)}`, () => assert.equal(validateProjectRoleName(name), ''));
}
for (const name of ['', '../agent', '.agent', '-agent', 'my agent', 'a/b', 'a\\b', '探索', 'a'.repeat(181)]) {
  test(`reject unsafe/invalid project role ID: ${name.slice(0, 30)}`, () => assert.ok(validateProjectRoleName(name)));
}

test('duplicate role ID check is case-insensitive', () => {
  assert.match(validateProjectRoleName('Explore', ['explore']), /同名/);
  assert.equal(validateProjectRoleName('new-agent', ['explore']), '');
});

test('create form starts with safe defaults, explicit target, and no derivation or sparse editor', () => {
  const draft = newProjectRole();
  assert.equal(draft.scope, 'project');
  assert.equal(draft.mcp, 'off');
  assert.equal(draft.loadExtensions, false);
  const html = render(h(ProjectSubagentCreateForm, { cwd: '/project', existingNames: ['explore'], onCreated() {}, onCancel() {} }));
  for (const label of ['角色 ID', '显示名称', '角色说明', '系统提示词', '工具权限', '加载技能', '连接 MCP', '保存项目角色', '取消']) assert.ok(html.includes(label));
  assert.match(html, /\/project\/\.pi\/agents\//);
  assert.match(html, /type="submit"[^>]*disabled=""/);
  assert.doesNotMatch(html, /保存微调|高级：|删除角色/);
});
