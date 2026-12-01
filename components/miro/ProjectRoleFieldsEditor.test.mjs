import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { createJiti } from 'jiti';

registerHooks({ load(url, context, next) {
  return url.endsWith('.module.css') ? { format: 'module', shortCircuit: true, source: 'export default new Proxy({}, {get: (_, key) => String(key)});' } : next(url, context);
} });
const jiti = createJiti(import.meta.url, { jsx: { runtime: 'automatic' }, tsconfigPaths: true });
const { createElement: h } = await jiti.import('react');
const { renderToStaticMarkup: render } = await jiti.import('react-dom/server');
const { hasRoleOverride, updateRoleOverride, roleOverridesDirty, roleSkillsMode, roleOverrideError, RoleOverrideRow, RoleSkillsPicker, RoleToolChips, ProjectRoleFieldsEditor } = await jiti.import('./ProjectRoleFieldsEditor.tsx');

for (const [key, value] of Object.entries({ model: 'p/model', thinking: 'off', tools: [], skills: [], loadSkills: false, loadExtensions: false, mcp: 'off', mcpServers: [], codemode: 'inherit', extensions: [] })) {
  test(`${key}: explicit false/empty/inherit values count as overrides and can be individually restored`, () => {
    const original = { model: 'p/previous' };
    const changed = updateRoleOverride(original, key, value);
    assert.equal(hasRoleOverride(changed, key), true);
    assert.deepEqual(changed[key], value);
    assert.deepEqual(original, { model: 'p/previous' });
    const restored = updateRoleOverride(changed, key, undefined);
    assert.equal(hasRoleOverride(restored, key), false);
    assert.equal(Object.hasOwn(restored, key), false);
    if (key !== 'model') assert.equal(restored.model, original.model);
  });
}

test('dirty comparison ignores object insertion order but preserves [] versus omission', () => {
  assert.equal(roleOverridesDirty({ model: 'p/a', tools: [] }, { tools: [], model: 'p/a' }), false);
  assert.equal(roleOverridesDirty({ skills: [] }, {}), true);
  assert.equal(roleOverridesDirty({ loadSkills: false }, {}), true);
  assert.equal(roleOverridesDirty({}, { codemode: 'inherit' }), true);
  assert.equal(roleOverridesDirty({}, {}), false);
});

test('skill modes distinguish omitted, explicitly empty, and selected lists', () => {
  assert.equal(roleSkillsMode(undefined), 'inherit');
  assert.equal(roleSkillsMode([]), 'empty');
  assert.equal(roleSkillsMode(['review']), 'list');
  for (const [value, selected] of [[undefined, 'inherit'], [[], 'empty'], [['review'], 'list']]) {
    const html = render(h(RoleSkillsPicker, { value, availableSkills: ['review', 'testing'], onChange() {} }));
    assert.match(html, new RegExp(`value="${selected}" selected=""`));
    if (selected === 'list') {
      assert.match(html, /type="checkbox" checked=""\/>review/);
      assert.match(html, /type="checkbox"\/>testing/);
      assert.doesNotMatch(html, /补充技能名称/);
    }
  }
});

test('overridden rows show violet treatment, badge and restore action even for false or []', () => {
  for (const [field, value] of [['skills', []], ['loadSkills', false], ['codemode', 'inherit']]) {
    const html = render(h(RoleOverrideRow, { fields: { [field]: value }, field, label: field, onRestore() {} }, 'control'));
    assert.match(html, /class="row tuned"/);
    assert.match(html, /data-tuned="true"/);
    assert.match(html, /已微调/);
    assert.match(html, /恢复继承/);
    assert.doesNotMatch(html, /跟随全局：/);
  }
});

test('inherited row is neutral and reports the baseline rather than pretending to override', () => {
  const html = render(h(RoleOverrideRow, { fields: {}, field: 'tools', baseProfile: { tools: ['read', 'grep'] }, label: '工具权限', onRestore() {} }));
  assert.match(html, /data-tuned="false"/);
  assert.match(html, /跟随全局：read、grep/);
  assert.doesNotMatch(html, /已微调|恢复继承|class="row tuned"/);
});

test('inherited tools are disabled chips and custom tools include extension selectors', () => {
  const inherited = render(h(RoleToolChips, { value: ['read'], readOnly: true }));
  assert.equal((inherited.match(/type="checkbox"/g) ?? []).length, 8);
  assert.equal((inherited.match(/disabled=""/g) ?? []).length, 8);
  assert.doesNotMatch(inherited, /扩展工具选择器/);
  const custom = render(h(RoleToolChips, { value: ['read', 'ext:my-adapter'], onChange() {} }));
  assert.match(custom, /ext:my-adapter/);
  assert.match(custom, /扩展工具选择器/);
});

test('client validation mirrors model/list/tool bounds of sparse API', () => {
  assert.equal(roleOverrideError({ model: 'p/model', tools: ['powershell', 'ext:adapter/tool'], skills: [] }), '');
  for (const fields of [{ model: ' x' }, { model: 'x'.repeat(257) }, { skills: ['a\nb'] }, { tools: ['rm'] }, { tools: ['ext:has space'] }, { skills: Array(257).fill('skill') }]) assert.ok(roleOverrideError(fields));
  assert.equal(roleOverrideError({ skills: Array(256).fill('skill') }), '');
});

test('editor offers eight visual fields, read-only JSON preview, and blocks writes before loading', () => {
  const html = render(h(ProjectRoleFieldsEditor, { cwd: '/project', name: 'explore' }));
  for (const field of ['model', 'thinking', 'tools', 'loadSkills', 'skills', 'mcp', 'codemode', 'loadExtensions']) assert.match(html, new RegExp(`data-field="${field}"`));
  assert.match(html, /<fieldset disabled=""/);
  assert.match(html, /保存微调/);
  assert.match(html, /全部恢复跟随全局/);
  assert.match(html, /<details><summary>查看生成的稀疏覆盖 JSON<\/summary><pre>/);
  assert.doesNotMatch(html, /<textarea/);
});

test('theme uses accent 3px left rule on tuned rows and theme-aware backgrounds, never a fixed light surface', () => {
  const css = readFileSync(new URL('./ProjectRoleFieldsEditor.module.css', import.meta.url), 'utf8');
  assert.match(css, /\.tuned\s*\{[^}]*border-left:\s*3px solid var\(--role-accent\)/);
  assert.match(css, /color-mix\(in srgb, var\(--role-accent\)/);
  for (const variable of ['--bg', '--bg-panel', '--border', '--text', '--text-muted', '--accent']) assert.ok(css.includes(`var(${variable})`));
});
