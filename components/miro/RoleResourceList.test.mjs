import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { before, after, beforeEach, test } from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const { chromium, expect } = require('playwright/test');
// Execute actual React components/hooks in Chrome; adapt only CSS imports like a bundler.
const modules = new Map(), stylesheets = [];
function include(path) {
  if (modules.has(path)) return path;
  modules.set(path, null);
  if (path.endsWith('.css')) {
    const prefix = `m${stylesheets.length}_`;
    stylesheets.push(readFileSync(path, 'utf8').replace(/\.([a-zA-Z][\w-]*)/g, (_, name) => `.${prefix}${name}`));
    modules.set(path, { code: `module.exports=new Proxy({}, {get:(_,key)=>key==='__esModule'?false:${JSON.stringify(prefix)}+key});`, deps: {} });
    return path;
  }
  let code = readFileSync(path, 'utf8');
  if (path.endsWith('.tsx')) code = ts.transpileModule(code, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
  const deps = {};
  for (const [, spec] of code.matchAll(/require\(["']([^"']+)["']\)/g)) deps[spec] = include(spec.startsWith('.') ? require.resolve(resolve(dirname(path), /\.[a-z]+$/.test(spec) ? spec : `${spec}.tsx`)) : createRequire(path).resolve(spec));
  modules.set(path, { code, deps });
  return path;
}
const entry = include(resolve('components/miro/RoleResourceList.tsx'));
const react = include(require.resolve('react')), client = include(require.resolve('react-dom/client'));
const editorCss = include(resolve('components/miro/ProjectRoleFieldsEditor.module.css'));
const dialogCss = include(resolve('components/miro/ProjectCapabilitiesDialog.module.css'));
const factories = [...modules].map(([id, { code, deps }]) => `${JSON.stringify(id)}:[function(module,exports,require){\n${code}\n},${JSON.stringify(deps)}]`).join(',');
const bundle = `(()=>{const process={env:{NODE_ENV:'production'}}, modules={${factories}},cache={};function load(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};const [fn,deps]=modules[id];fn(m,m.exports,s=>load(deps[s]));return m.exports;}window.React=load(${JSON.stringify(react)});window.List=load(${JSON.stringify(entry)}).RoleResourceList;window.editor=load(${JSON.stringify(editorCss)}).editor;window.dialogClass=load(${JSON.stringify(dialogCss)}).dialog;window.root=load(${JSON.stringify(client)}).createRoot(document.getElementById('root'));})();`;
let browser, page;
before(async () => {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.setContent('<style>:root{--bg:#fff;--bg-panel:#fafafa;--bg-hover:#eee;--border:#ccc;--text:#222;--text-muted:#777;--accent:#36c;}#root{width:560px}</style><div id="root"></div><button id="outside">外部</button>');
  await page.addStyleTag({ content: stylesheets.join('\n') });
  await page.addScriptTag({ content: bundle });
  page.setDefaultTimeout(5000);
});
after(async () => { await browser?.close(); });
beforeEach(async () => {
  await page.evaluate(() => { root.render(null); window.calls = []; window.resets = 0; });
  await expect(page.locator('#root')).toBeEmpty();
});
function row(name, extra = {}) { return { id: name, name, key: `key:${name}`, enabled: true, status: '已关闭', ...extra }; }
function group(id, leaves = [], children = [], extra = {}) {
  return { id, label: id, nodeKind: 'directory', depth: 0, defaultCollapsed: true, leaves, children, allRows: [...leaves, ...children.flatMap(g => g.allRows)], stats: {}, ...extra };
}
const fixtures = [group('继承自全局', [row('Alpha')], [group('本地技能', [row('Manual', { enabled: false, originalManual: true }), row('Blocked', { enabled: false, originalManual: true, skillBlocked: true })], [group('子目录', [row('Nested')])])], { nodeKind: 'scope' }), group('本项目专属', [row('Project'), row('Untrusted', { inactive: 'untrusted' })], [], { nodeKind: 'project-only' })];
async function mount(props = {}, { reset = true, modal = false } = {}) {
  await page.evaluate(({ props, reset, modal }) => {
    function Harness() {
      const [value, setValue] = React.useState(props.value);
      return React.createElement(modal ? 'dialog' : 'div', {
        className: modal ? `${editor} ${dialogClass}` : editor,
        ref: modal ? el => { if (el && !el.open) el.showModal(); } : undefined,
      }, React.createElement(List, { ...props, value,
        onChange: next => { calls.push(next); setValue(next); },
        onReset: reset ? () => { resets++; setValue(undefined); } : undefined,
      }));
    }
    root.render(React.createElement(Harness));
  }, { props: { kind: 'mcp', enabled: true, groups: fixtures, ...props }, reset, modal });
  await expect(page.getByRole('searchbox')).toBeVisible();
}
const namedGroup = name => page.getByRole('group', { name, exact: true });
const checkbox = name => page.getByRole('checkbox', { name, exact: true });
async function action(name, enable) {
  await namedGroup(name).getByRole('button', { name: `${name} 操作`, exact: true }).click();
  await page.getByRole('menuitem', { name: enable ? '开启整组' : '关闭整组', exact: true }).click();
}
async function lastSelection() { return page.evaluate(() => calls.at(-1)); }

test('all groups start expanded, keep recursive DOM ownership and exact checkbox names', async () => {
  await mount();
  assert.equal(await page.getByRole('checkbox').count(), 6);
  for (const [groupName, names] of [['继承自全局', ['Alpha', 'Manual', 'Blocked', 'Nested']], ['本地技能', ['Manual', 'Blocked', 'Nested']], ['子目录', ['Nested']], ['本项目专属', ['Project', 'Untrusted']]]) {
    for (const name of names) assert.equal(await namedGroup(groupName).getByRole('checkbox', { name, exact: true }).count(), 1);
    await expect(namedGroup(groupName).getByRole('button', { expanded: true }).first()).toBeVisible();
  }
  assert.equal(await namedGroup('继承自全局').getByRole('checkbox', { name: 'Project', exact: true }).count(), 0);
  await expect(checkbox('Manual')).toBeDisabled();
  await expect(checkbox('Blocked')).toBeDisabled();
  await expect(checkbox('Untrusted')).toBeDisabled();
  for (const name of ['Manual', 'Blocked', 'Untrusted']) await expect(checkbox(name)).toHaveAccessibleName(name);
});

test('search matches names and keys, retains ancestor paths, hides empty groups and updates counts', async () => {
  await mount();
  await page.getByRole('searchbox').fill('KEY:nested');
  assert.equal(await page.getByRole('checkbox').count(), 1);
  for (const name of ['继承自全局', '本地技能', '子目录']) await expect(namedGroup(name)).toBeVisible();
  assert.equal(await namedGroup('本项目专属').count(), 0);
  await expect(page.getByRole('button', { name: '全部 1', exact: true })).toBeVisible();
  await page.getByRole('searchbox').fill('  manUAL  ');
  await expect(checkbox('Manual')).toBeVisible();
  await page.getByRole('searchbox').fill('missing');
  await expect(page.getByText('没有匹配的服务器')).toBeVisible();
});

test('skills use the actual sidebar hierarchy, search and folding', async () => {
  const directory = group('review', [row('Nested', { source: '/local/review/Nested/SKILL.md' })], [], { depth: 2 });
  const local = group('本地技能', [], [directory], { nodeKind: 'source', sourceTitle: '/local', depth: 1 });
  await mount({ kind: 'skills', groups: [group('全局来源', [], [local], { nodeKind: 'scope' })] });
  const title = page.getByRole('button', { name: /本地技能/ });
  await expect(title).toHaveAttribute('aria-expanded', 'false');
  await expect(checkbox('Nested')).toHaveCount(0);
  await page.getByRole('searchbox').fill('review/');
  await expect(checkbox('Nested')).toBeVisible();
  await expect(title).toBeDisabled();
  await page.getByRole('searchbox').clear();
  await expect(title).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: '已选 1', exact: true }).click();
  await expect(checkbox('Nested')).toBeChecked();
  await page.getByRole('button', { name: '全部 1', exact: true }).press('Enter');
  await expect(checkbox('Nested')).toHaveCount(0);
});

test('skill group switches reach mixed/all/none and change only eligible group members, even during search', async () => {
  await mount({ kind: 'skills', enabled: false, value: ['key:Alpha', 'key:Project', 'key:Blocked', 'missing'] });
  await expect(page.getByText('加载技能已关闭，仍可编辑列表。')).toBeVisible();
  const toggle = checkbox('继承自全局 组内技能选择');
  await expect(toggle).toHaveAttribute('aria-checked', 'mixed');
  await page.getByRole('searchbox').fill('Alpha');
  await toggle.focus(); await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  assert.deepEqual(new Set(await lastSelection()), new Set(['key:Alpha', 'key:Manual', 'key:Nested', 'key:Project', 'key:Blocked', 'missing']));
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  assert.deepEqual(await lastSelection(), ['key:Project', 'key:Blocked', 'missing']);
  await page.getByRole('searchbox').fill('Manual');
  await expect(checkbox('Manual')).toBeEnabled();
  await expect(page.getByText('仅手动', { exact: true })).toBeVisible();
});

test('unavailable-only groups have disabled switches, with individual removal still available', async () => {
  await mount({ kind: 'skills', value: ['key:Blocked'], groups: [group('Blocked group', [row('Blocked', { enabled: false, excluded: true })])] });
  await expect(checkbox('Blocked group 组内技能选择')).toBeDisabled();
  await expect(checkbox('Blocked')).toHaveCount(0);
  await page.getByRole('searchbox').fill('Blocked');
  await expect(checkbox('Blocked')).toBeDisabled();
  await expect(page.getByText('配置排除')).toBeVisible();
  await page.getByRole('button', { name: '移除 key:Blocked' }).click();
  assert.deepEqual(await lastSelection(), []);
});

test('collapse/expand preserves child collapse state and leaves other groups untouched', async () => {
  await mount();
  const title = name => namedGroup(name).getByRole('button', { name: new RegExp(`^${name} 已选`) }).first();
  await title('子目录').click();
  assert.equal(await checkbox('Nested').count(), 0);
  await title('继承自全局').click();
  assert.equal(await checkbox('Alpha').count(), 0);
  await expect(checkbox('Project')).toBeVisible();
  await title('继承自全局').click();
  await expect(checkbox('Alpha')).toBeVisible();
  assert.equal(await checkbox('Nested').count(), 0);
  await title('子目录').click();
  await expect(checkbox('Nested')).toBeVisible();
});

test('MCP recursive batches preserve existing menu behaviour beyond filters', async () => {
  await mount({ value: ['key:Project', 'key:Blocked', 'missing'] });
  await page.getByRole('searchbox').fill('Alpha');
  await action('继承自全局', true);
  assert.deepEqual(new Set(await lastSelection()), new Set(['key:Project', 'key:Blocked', 'missing', 'key:Alpha', 'key:Nested']));
  await namedGroup('继承自全局').getByRole('button', { name: '继承自全局 操作', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '开启整组' })).toBeDisabled();
  await page.getByRole('menuitem', { name: '关闭整组' }).click();
  assert.deepEqual(new Set(await lastSelection()), new Set(['key:Project', 'missing']));
  await namedGroup('继承自全局').getByRole('button', { name: '继承自全局 操作', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '关闭整组' })).toBeDisabled();
});

test('nested group batch never changes parent-owned rows or siblings', async () => {
  await mount({ value: ['key:Alpha', 'key:Project'] });
  await action('子目录', true);
  assert.deepEqual(new Set(await lastSelection()), new Set(['key:Alpha', 'key:Project', 'key:Nested']));
  await action('本地技能', false);
  assert.deepEqual(new Set(await lastSelection()), new Set(['key:Alpha', 'key:Project']));
});

test('menus support keyboard navigation, Esc focus return and outside click', async () => {
  await mount({ value: ['key:Alpha'] });
  const trigger = page.getByRole('button', { name: '继承自全局 操作', exact: true });
  await trigger.focus(); await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: '开启整组' })).toBeFocused();
  await page.keyboard.press('End'); await expect(page.getByRole('menuitem', { name: '关闭整组' })).toBeFocused();
  await page.keyboard.press('Home'); await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: '关闭整组' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  assert.equal(await page.getByRole('menu').count(), 0);
  await trigger.click(); await page.locator('#outside').click();
  assert.equal(await page.getByRole('menu').count(), 0);
});

test('global actions ignore filters, reset default discovery, and preserve explicit empty semantics', async () => {
  await mount({ kind: 'skills', value: ['key:Blocked', 'missing'] });
  await page.getByRole('searchbox').fill('Project');
  await page.getByRole('button', { name: '全选', exact: true }).click();
  assert.deepEqual(new Set(await lastSelection()), new Set(['key:Alpha', 'key:Manual', 'key:Nested', 'key:Project', 'key:Blocked', 'missing']));
  await page.getByRole('button', { name: '清空', exact: true }).click();
  assert.deepEqual(await lastSelection(), []);
  await expect(page.getByText('指定列表')).toBeVisible();
  await page.getByRole('button', { name: '恢复默认列表' }).click();
  await expect(page.getByText('默认发现')).toBeVisible();
  assert.equal(await page.evaluate(() => resets), 1);
});

test('master-off notice keeps checkboxes editable; missing/unavailable selections remain removable', async () => {
  await mount({ kind: 'mcp', enabled: false, value: ['missing', 'key:Untrusted'] }, { reset: false });
  await expect(page.getByText('「连接 MCP」总开关当前关闭，勾选将在开启后生效。')).toBeVisible();
  await expect(page.getByRole('button', { name: '恢复默认列表' })).toHaveCount(0);
  await checkbox('Alpha').check();
  assert.deepEqual(new Set(await lastSelection()), new Set(['missing', 'key:Untrusted', 'key:Alpha']));
  await page.getByRole('button', { name: '移除 missing', exact: true }).click();
  assert.deepEqual(new Set(await lastSelection()), new Set(['key:Untrusted', 'key:Alpha']));
});

test('empty catalog exposes search/filter and disabled global actions without phantom groups', async () => {
  await mount({ groups: [] });
  await expect(page.getByText('目录暂无条目')).toBeVisible();
  await expect(page.getByRole('button', { name: '全选', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '清空', exact: true })).toBeDisabled();
});

test('nested headers have depth-based top/bottom sticky styles and unclipped block group ancestors', async () => {
  await mount();
  for (const [name, depth] of [['继承自全局', 0], ['本地技能', 1], ['子目录', 2]]) {
    const heading = namedGroup(name).locator(':scope > div').first();
    const actual = await heading.evaluate(el => {
      const css = getComputedStyle(el), groupCss = getComputedStyle(el.parentElement);
      return { position: css.position, top: css.top, bottom: css.bottom, height: css.height, overflow: groupCss.overflow, display: groupCss.display };
    });
    assert.deepEqual(actual, { position: 'sticky', top: `${depth * 30}px`, bottom: `${depth * 30}px`, height: '30px', overflow: 'visible', display: 'block' });
  }
});

test('real scroll pins headers at top and bottom and expansion reveals a pinned group', async () => {
  const many = Array.from({ length: 24 }, (_, i) => row(`item-${i}`));
  await mount({ groups: [group('Root', many.slice(0, 12), [group('Child', many.slice(12))]), group('Other', [row('Other')])] });
  const box = page.locator('[data-enabled]');
  const header = namedGroup('Child').locator(':scope > div').first();
  const topPosition = () => header.evaluate(el => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom }));
  const boxRect = await box.boundingBox();
  let position = await topPosition();
  assert.ok(Math.abs(position.bottom - (boxRect.y + boxRect.height - 31)) < 2, 'nested child is pinned one row above bottom edge');
  await box.evaluate(el => { el.scrollTop = 550; });
  await expect.poll(async () => Math.abs((await topPosition()).top - (boxRect.y + 31)), { message: 'child pins below root at top edge' }).toBeLessThan(2);
  await header.locator('[data-chevron]').click();
  await expect(checkbox('item-12')).toHaveCount(0);
  await header.getByRole('button', { expanded: false }).first().click();
  await expect(checkbox('item-12')).toBeVisible();
  await expect.poll(() => box.evaluate(el => el.scrollTop)).toBeLessThan(500);
});

test('showModal menus stay in the dialog top layer, fit its bounds and remain clickable', async () => {
  await mount({ value: [] }, { modal: true });
  await page.getByRole('button', { name: '继承自全局 操作', exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  assert.equal(await menu.evaluate(el => el.closest('dialog').contains(el)), true);
  const geometry = await menu.evaluate(el => {
    const rect = el.getBoundingClientRect(), dialog = el.closest('dialog').getBoundingClientRect();
    const css = getComputedStyle(el), button = getComputedStyle(el.querySelector('button'));
    const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 15);
    return { inside: rect.left >= dialog.left && rect.right <= dialog.right && rect.top >= dialog.top && rect.bottom <= dialog.bottom && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
      hit: el.contains(target), background: css.backgroundColor, border: css.borderTopWidth, shadow: css.boxShadow, radius: css.borderTopLeftRadius,
      padding: button.padding, buttonBorder: button.borderTopWidth };
  });
  assert.deepEqual(geometry, { inside: true, hit: true, background: 'rgb(255, 255, 255)', border: '1px', shadow: 'rgba(0, 0, 0, 0.12) 0px 8px 24px 0px', radius: '8px', padding: '5px 9px', buttonBorder: '0px' });
  await page.getByRole('menuitem', { name: '开启整组' }).click();
  assert.deepEqual(new Set(await lastSelection()), new Set(['key:Alpha', 'key:Nested']));
  await expect(menu).toHaveCount(0);
});

test('search and every status switch reset a genuinely scrolled list to the top', async () => {
  const many = Array.from({ length: 80 }, (_, i) => row(`resource-${i}`));
  await mount({ groups: [group('Long', many)], value: many.filter((_, i) => i % 2).map(row => row.key) });
  const box = page.locator('[data-enabled]');
  for (const mode of ['已生效', '未生效', '全部']) {
    await box.evaluate(el => { el.scrollTop = 250; });
    assert.ok(await box.evaluate(el => el.scrollTop) > 0);
    await page.getByRole('button', { name: new RegExp(`^${mode} `) }).click();
    await expect.poll(() => box.evaluate(el => el.scrollTop)).toBe(0);
  }
  for (const query of ['resource', 'resource-', '']) {
    await box.evaluate(el => { el.scrollTop = 250; });
    await page.getByRole('searchbox').fill(query);
    await expect.poll(() => box.evaluate(el => el.scrollTop)).toBe(0);
  }
});

for (const width of [1440, 600]) test(`${width}px: sibling and nested headers never overlap while scrolling`, async () => {
  await page.setViewportSize({ width, height: 900 });
  try {
    const children = Array.from({ length: 7 }, (_, index) => group(`plugin-${index}`, Array.from({ length: index % 3 + 1 }, (_, i) => row(`plugin-${index}-${i}`)), index % 2 ? [group(`nested-${index}`, [row(`deep-${index}`)])] : []));
    await mount({ groups: [group('Scope', [row('lead')], children), group('Project', [row('project')], [group('Local', [row('local')])])] });
    const box = page.locator('[data-enabled]');
    const max = await box.evaluate(el => el.scrollHeight - el.clientHeight);
    // Sub-row steps exercise the exact transition where a natural heading straddles
    // the bottom slot, not just the fully pinned resting positions.
    for (let offset = 0; offset <= max + 7; offset += 7) {
      const result = await box.evaluate(async (el, offset) => {
        el.scrollTop = offset;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const viewport = el.getBoundingClientRect();
        return [...el.querySelectorAll('[data-resource-heading]')].filter(header => getComputedStyle(header).visibility === 'visible').map(header => {
          const rect = header.getBoundingClientRect();
          return { name: header.parentElement.getAttribute('aria-label'), top: rect.top, bottom: rect.bottom };
        }).filter(rect => rect.bottom > viewport.top + el.clientTop && rect.top < viewport.top + el.clientTop + el.clientHeight).sort((a, b) => a.top - b.top);
      }, offset);
      for (let i = 1; i < result.length; i++) assert.ok(result[i - 1].bottom <= result[i].top + 1, `offset ${offset}: ${JSON.stringify(result)}`);
    }
  } finally { await page.setViewportSize({ width: 1000, height: 800 }); }
});

for (const width of [1000, 600]) test(`${width}px: tree buttons keep explicit compact dimensions inside editor/dialog styles`, async () => {
  await page.setViewportSize({ width, height: 800 });
  try {
    await mount({}, { modal: true });
    const trigger = page.getByRole('button', { name: '继承自全局 操作', exact: true });
    await trigger.focus();
    assert.deepEqual(await trigger.evaluate(el => {
      const css = getComputedStyle(el), rect = el.getBoundingClientRect();
      return [rect.width, rect.height, css.padding, css.borderTopWidth];
    }), [width === 600 ? 38 : 22, width === 600 ? 38 : 22, '0px', '0px']);
    const title = namedGroup('继承自全局').getByRole('button', { name: /^继承自全局 已选/ }).first();
    assert.deepEqual(await title.evaluate(el => { const css = getComputedStyle(el); return [css.padding, css.borderTopWidth, el.getBoundingClientRect().height]; }), ['0px 4px', '0px', width === 600 ? 44 : 26]);
    await trigger.click();
    await expect(page.getByRole('menuitem', { name: '开启整组' })).toHaveCSS('padding', '5px 9px');
    await expect(page.getByRole('menuitem', { name: '开启整组' })).toHaveCSS('border-top-width', '0px');
  } finally { await page.setViewportSize({ width: 1000, height: 800 }); }
});

test('coarse/mobile targets and sticky offsets scale together', async () => {
  await page.setViewportSize({ width: 600, height: 800 });
  try {
    await mount();
    const header = namedGroup('本地技能').locator(':scope > div').first();
    assert.deepEqual(await header.evaluate(el => { const css = getComputedStyle(el); return [css.height, css.top, css.bottom]; }), ['44px', '44px', '44px']);
    await expect(page.getByRole('button', { name: '继承自全局 操作', exact: true })).toHaveCSS('opacity', '1');
  } finally { await page.setViewportSize({ width: 1000, height: 800 }); }
});
