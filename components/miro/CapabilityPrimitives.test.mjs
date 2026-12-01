import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { before, after, beforeEach, test } from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const { chromium } = require('playwright');
const file = resolve('components/miro/CapabilityPrimitives.tsx');
const css = readFileSync(file.replace('.tsx', '.module.css'), 'utf8');
// A tiny CommonJS bundle runs the actual React component in a clean browser.
// Only the CSS-module import is adapted, as in a bundler; no component/hooks are mocked.
const modules = new Map();
function include(path) {
  if (modules.has(path)) return path;
  modules.set(path, null);
  if (path.endsWith('.css')) {
    modules.set(path, { code: 'module.exports = new Proxy({}, {get: (_, key) => key === "__esModule" ? false : key});', deps: {} });
    return path;
  }
  let code = readFileSync(path, 'utf8');
  if (path.endsWith('.tsx')) code = ts.transpileModule(code, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
  const deps = {};
  for (const match of code.matchAll(/require\(["']([^"']+)["']\)/g)) {
    const spec = match[1];
    const target = spec.startsWith('.') ? require.resolve(resolve(dirname(path), spec)) : createRequire(path).resolve(spec);
    deps[spec] = include(target);
  }
  modules.set(path, { code, deps });
  return path;
}
const entry = include(file), react = include(require.resolve('react')), client = include(require.resolve('react-dom/client'));
const factories = [...modules].map(([id, item]) => `${JSON.stringify(id)}:[function(module,exports,require){\n${item.code}\n},${JSON.stringify(item.deps)}]`).join(',');
const bundle = `(() => { const process={env:{NODE_ENV:'production'}}; const modules={${factories}},cache={}; function load(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};const [fn,deps]=modules[id];fn(m,m.exports,s=>load(deps[s]));return m.exports;} window.React=load(${JSON.stringify(react)}); window.Primitives=load(${JSON.stringify(entry)});window.root=load(${JSON.stringify(client)}).createRoot(document.getElementById('root')); })();`;
let browser, page;
before(async () => {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  page = await browser.newPage();
  await page.setContent('<div id="root"></div><button id="outside">外部</button>');
  await page.addStyleTag({ content: ':root { --accent: #2563eb; }\n' + readFileSync(resolve('app/settings.css'), 'utf8') + '\n' + css });
  await page.addScriptTag({ content: bundle });
});
after(async () => { await browser?.close(); });
beforeEach(async () => {
  await page.evaluate(() => { window.calls = []; window.root.render(null); });
  await page.waitForFunction(() => document.getElementById('root').childElementCount === 0);
});
async function mount(name, props = {}) {
  await page.evaluate(({ name, props }) => {
    const callbacks = {
      onChange: next => calls.push(next), onQueryChange: next => calls.push(next),
      onFilterChange: next => calls.push(next), onAction: next => calls.push(next),
      onSelect: row => calls.push(['select', row.id]),
      onQuickAction: (row, next) => calls.push([row.id, next]),
      onGroupBatch: (label, rows, action) => calls.push([label, rows.map(row => row.id), action]),
    };
    root.render(React.createElement(Primitives[name], { ...callbacks, ...props }));
  }, { name, props });
  await page.waitForTimeout(30);
}
function row(kind, extra = {}) {
  return { id: kind, name: kind, enabled: kind !== 'blocked', customization: kind, choice: kind === 'forced-on' ? 'on' : kind === 'blocked' ? 'off' : 'inherit', canToggle: true, canReset: true, statusText: '状态说明', sourceText: '全局来源', ...extra };
}
function group(rows, extra = {}) {
  return { id: 'g', label: '目录', nodeKind: 'directory', depth: 0, leaves: rows, children: [], allRows: rows,
    stats: { total: rows.length, active: rows.filter(r => r.enabled).length, customized: rows.filter(r => r.customization !== 'inherited').length, blocked: rows.filter(r => r.customization === 'blocked').length, forcedOn: rows.filter(r => r.customization === 'forced-on').length, projectOnly: rows.filter(r => r.customization === 'project-only').length, tuned: rows.filter(r => r.customization.startsWith('role-')).length }, ...extra };
}
test('natural agent groups nest source/directory/rows and scroll without sticky slots or click compensation', async () => {
  const rows = Array.from({ length: 24 }, (_, i) => row(`agent-${i}`, { enabled: false }));
  const blocked = row('unavailable', { canToggle: false });
  const dormant = row('dormant', { inactive: 'shadowed' });
  const children = [group([...rows.slice(0, 12), blocked, dormant], { id: 'research', label: '研究', depth: 1 }), group(rows.slice(12), { id: 'backend', label: '后端', depth: 1 })];
  const source = group([...rows, blocked, dormant], { id: 'source', label: '全局来源', nodeKind: 'scope', leaves: [], children });
  await mount('CapabilityTreeList', { nodes: [source], selectedId: null, editable: true, naturalGroups: true });
  assert.equal(await page.locator('[data-group-container="source"] > .groupBody > [data-group-container]').count(), 2);
  assert.equal(await page.locator('[data-sticky-top], [data-sticky-bottom]').count(), 0);
  assert.deepEqual(await page.locator('.groupHeading').evaluateAll(els => els.map(el => getComputedStyle(el).position)), ['static', 'static', 'static']);
  await page.locator('#root').evaluate(el => { el.style.height = '200px'; el.style.overflowY = 'auto'; });
  const measure = () => page.locator('[data-group-id="research"]').evaluate(el => el.getBoundingClientRect().top);
  const before = await measure();
  await page.locator('#root').evaluate(el => { el.scrollTop = 150; });
  assert.ok(Math.abs((before - await measure()) - 150) < 1);
  await page.locator('#root').evaluate(el => { el.scrollTop = 0; });
  await page.getByRole('switch', { name: '研究 组内能力启用', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => calls), [['研究', rows.slice(0, 12).map(row => row.id), true]]);
  const title = page.getByRole('button', { name: /研究/ }).first();
  await title.click();
  assert.equal(await page.locator('[data-group-container="research"] > .groupBody').count(), 0);
  await title.click();
  assert.equal(await page.locator('#root').evaluate(el => el.scrollTop), 0);
  await page.locator('#root').evaluate(el => { el.style.height = ''; el.style.overflowY = ''; });
  // Other capability kinds keep the existing flat sticky rendering by default.
  await mount('CapabilityTreeList', { nodes: [group(rows)], selectedId: null, editable: true });
  assert.equal(await page.locator('[data-group-container]').count(), 0);
  assert.equal(await page.locator('.groupHeading').evaluate(el => getComputedStyle(el).position), 'sticky');
});

test('natural agents match skill arrow/text/leaf x positions without cumulative nesting padding', async () => {
  const long = row('long', { name: 'A very long agent name '.repeat(20) });
  const nested = group([long], { id: 'depth2', label: '二级目录', depth: 2 });
  const directory = group([long], { id: 'depth1', label: '一级目录', depth: 1, leaves: [], children: [nested] });
  const source = group([long], { id: 'scope', label: '全局来源', nodeKind: 'scope', leaves: [], children: [directory] });
  await page.locator('#root').evaluate(el => { el.style.width = '320px'; });
  const measure = () => page.locator('.tree').evaluate(tree => {
    const base = tree.getBoundingClientRect().x;
    const x = el => el.getBoundingClientRect().x - base;
    return {
      headings: [...tree.querySelectorAll('.groupHeading')].map(el => ({ x: x(el), arrow: x(el.querySelector('.chevron')), text: x(el.querySelector('.name')), width: el.getBoundingClientRect().width })),
      leaf: x(tree.querySelector('.rowSelect .name')),
      leafWidth: tree.querySelector('.rowSelect .name').getBoundingClientRect().width,
      overflow: tree.scrollWidth > tree.clientWidth,
    };
  });
  await mount('CapabilityTreeList', { nodes: [source], selectedId: null, editable: false, directSkillsOnly: true, revealMatchingSkills: true });
  const skills = await measure();
  await mount('CapabilityTreeList', { nodes: [source], selectedId: null, editable: false, naturalGroups: true });
  const agents = await measure();
  assert.deepEqual(agents, skills);
  assert.deepEqual(agents.headings.map(h => h.arrow), [8, 20, 32]);
  assert.deepEqual(agents.headings.map(h => h.text), [32, 44, 56]);
  assert.ok(agents.headings.every(h => h.x === 0 && h.width === 320));
  assert.equal(agents.leaf, 81);
  assert.ok(agents.leafWidth > 180);
  assert.equal(agents.overflow, false);
  assert.ok((await page.locator('.rowSelect').getAttribute('title')).includes(long.name));
  assert.equal(await page.locator('.groupIcon').count(), 0);
  assert.deepEqual(await page.locator('.groupHeading').evaluateAll(els => els.map(el => getComputedStyle(el).position)), ['static', 'static', 'static']);
  await page.locator('#root').evaluate(el => { el.style.width = ''; });
});

test('actual read-only skill groups show blue/right, orange/center and gray/left from loaded counts', async () => {
  const cases = [[28, 75], [13, 23], [4, 4], [3, 3], [8, 8], [0, 34]];
  for (const [active, total] of cases) {
    const rows = Array.from({ length: total }, (_, i) => row(`skill-${i}`, { enabled: i < active, canToggle: false }));
    await mount('CapabilityTreeList', { nodes: [group(rows)], selectedId: null, editable: true, directSkillsOnly: true });
    const control = page.locator('.groupHeading .enableSwitch');
    assert.equal(await control.getAttribute('aria-checked'), String(active === total));
    assert.equal(await control.getAttribute('data-partial'), active > 0 && active < total ? 'true' : null);
    assert.equal(await control.isDisabled(), true);
    await page.waitForTimeout(180); // shared switch knob has a 150ms transition
    const visual = await control.evaluate(el => {
      const style = getComputedStyle(el, '::before');
      return { color: style.backgroundColor, transform: getComputedStyle(el.querySelector('.config-switch-knob')).transform };
    });
    assert.equal(visual.color, active === total ? 'rgb(37, 99, 235)' : active ? 'rgb(245, 158, 11)' : 'rgb(156, 163, 175)');
    assert.equal(visual.transform, active === total ? 'matrix(1, 0, 0, 1, 10, 0)' : active ? 'matrix(1, 0, 0, 1, 5, 0)' : 'none');
    await control.evaluate(el => el.click());
    assert.deepEqual(await page.evaluate(() => calls), []);
  }
});

test('filter exposes all and enabled counts, not policy differences', async () => {
  await mount('DiffFilterBar', { query: '', filter: 'all', counts: { all: 9, active: 6 } });
  await page.getByRole('searchbox').fill('工具');
  for (const name of ['全部 9', '已启用 6']) await page.getByRole('button', { name, exact: true }).click();
  assert.deepEqual(await page.evaluate(() => calls), ['工具', 'all', 'active']);
  assert.equal(await page.getByRole('button', { name: /本项目改动/ }).count(), 0);
});
test('collapsed groups show enabled counts regardless of legacy status', async () => {
  await mount('CapabilityTreeList', { nodes: [group([row('blocked'), row('forced-on')], { defaultCollapsed: true })], selectedId: null, editable: true });
  const heading = page.getByRole('button', { name: /目录.*1.*2/ });
  assert.equal(await heading.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('.rowSelect').count(), 0);
  assert.equal(await page.getByRole('radio').count(), 0);
});
test('row switches emit booleans by effective state, not legacy choice or source', async () => {
  await mount('CapabilityTreeList', { nodes: [group([row('global', { choice: 'inherit', enabled: false }), row('local', { enabled: true })])], selectedId: null, editable: true });
  assert.equal(await page.locator('button button').count(), 0);
  assert.match(await page.locator('.rowSelect').first().getAttribute('title'), /全局来源/);
  await page.getByRole('switch', { name: 'global 启用', checked: false }).press('Space');
  await page.getByRole('switch', { name: 'local 启用', checked: true }).press('Enter');
  assert.deepEqual(await page.evaluate(() => calls), [['global', true], ['local', false]]);
});
test('busy/read-only/inactive rows prevent mutations while allowing selection', async () => {
  const rows = [row('blocked'), row('inherited', { inactive: 'untrusted' })];
  await mount('CapabilityTreeList', { nodes: [group(rows)], selectedId: null, editable: true, busy: true });
  assert.equal(await page.getByRole('switch', { name: 'blocked 启用' }).isDisabled(), true);
  assert.equal(await page.getByRole('switch', { name: 'inherited 启用' }).count(), 0);
  await mount('CapabilityTreeList', { nodes: [group(rows)], selectedId: null, editable: false });
  assert.equal(await page.getByRole('switch').count(), 0);
  await page.locator('.rowSelect').first().click();
  assert.deepEqual(await page.evaluate(() => calls), [['select', 'blocked']]);
});
test('group switch changes only eligible members needing a change, including folded descendants', async () => {
  const on = row('global', { enabled: true });
  const off = row('local', { enabled: false, definition: true });
  const inactive = row('inactive', { enabled: false, inactive: 'shadowed' });
  const readonly = row('readonly', { enabled: false, canToggle: false });
  for (const allOn of [false, true]) {
    const child = group([on, { ...off, enabled: allOn }, inactive, readonly], { id: 'child', depth: 1, defaultCollapsed: true });
    await mount('CapabilityTreeList', { nodes: [group([], { label: '父目录', children: [child], allRows: child.allRows, stats: child.stats })], selectedId: null, editable: true });
    await page.getByRole('switch', { name: '父目录 组内能力启用', checked: allOn }).click();
  }
  assert.deepEqual(await page.evaluate(() => calls), [['父目录', ['local'], true], ['父目录', ['global', 'local'], false]]);
});
test('skill groups distinguish partial state and display separate directory and skill counts', async () => {
  const nodes = [group([row('on', { enabled: true }), row('off', { enabled: false })], {
    skillDirectories: { total: 2, active: 0, partial: 1 },
  })];
  await mount('CapabilityTreeList', { nodes, selectedId: null, editable: true });
  const heading = page.locator('.groupHeading');
  assert.match(await heading.innerText(), /目录 0\/2.*◐/s);
  assert.match(await heading.innerText(), /技能 1\/2/);
  await heading.getByRole('switch', { name: /部分启用/, checked: false }).press('Space');
  assert.deepEqual(await page.evaluate(() => calls), [['目录', ['off'], true]]);
});
test('skill scope opens by default, folds descendants without changing batch scope and does not stick', async () => {
  const direct = row('direct', { enabled: false });
  const nested = row('nested-skill', { enabled: false });
  const unavailable = row('shadowed', { inactive: 'shadowed', canToggle: false, enabled: false });
  const counts = { total: 0, active: 0, partial: 0 };
  const child = group([nested], { id: 'child', label: '子目录', depth: 1, nodeKind: 'directory', skillDirectories: counts });
  const parent = group([direct, nested, unavailable], { id: 'parent', nodeKind: 'scope', label: '全局来源', leaves: [direct, unavailable], children: [child], skillDirectories: { ...counts, total: 1 } });
  const inactive = group([unavailable], { id: 'inactive', label: '未生效来源', skillDirectories: counts });
  await mount('CapabilityTreeList', { nodes: [parent, inactive], selectedId: direct.id, editable: true, directSkillsOnly: true });
  assert.equal(await page.locator('.rowSelect').count(), 2);
  assert.equal(await page.locator('[data-group-id="parent"]').evaluate(el => getComputedStyle(el).position), 'relative');
  assert.equal(await page.getByRole('switch', { name: '未生效来源 组内能力启用' }).isDisabled(), true);
  assert.match(await page.getByRole('switch', { name: '未生效来源 组内能力启用' }).getAttribute('title'), /没有可切换技能/);
  const branch = page.getByRole('button', { name: /^全局来源/ });
  const subbranch = page.getByRole('button', { name: /子目录/ });
  await subbranch.waitFor();
  await page.getByRole('switch', { name: '全局来源 组内能力启用' }).click();
  assert.deepEqual(await page.evaluate(() => calls), [['全局来源', ['direct', 'nested-skill', 'shadowed'], true]]);
  await subbranch.click();
  assert.equal(await page.locator('.rowSelect').count(), 3);
  await branch.click();
  assert.equal(await subbranch.count(), 0);
  assert.equal(await page.locator('.rowSelect').count(), 0);
  await branch.click();
  assert.equal(await page.locator('.rowSelect').count(), 3);
  await page.getByRole('button', { name: /未生效来源/ }).click();
  assert.equal(await page.locator('.rowSelect').count(), 4);
});
test('long skill lists scroll all group headings out of the way', async () => {
  const groups = Array.from({ length: 48 }, (_, i) => group([row(`s${i}`)], { id: `source${i}` }));
  await mount('CapabilityTreeList', { nodes: groups, editable: true, directSkillsOnly: true });
  const bottom = await page.locator('.tree').evaluate(tree => {
    tree.style.cssText = 'max-height:180px;overflow:auto';
    tree.scrollTop = tree.scrollHeight;
    return tree.firstElementChild.getBoundingClientRect().bottom - tree.getBoundingClientRect().top;
  });
  assert.ok(bottom < 0);
});
test('skill search reveals only matching leaves and keeps the fold state for clearing search', async () => {
  const wanted = row('unknown-local');
  const other = row('other');
  const make = (leaves, id) => group(leaves, { id, label: id, skillDirectories: { total: 0, active: 0, partial: 0 } });
  const original = [make([wanted], 'closed'), make([other], 'open')];
  const props = { selectedId: null, editable: true, directSkillsOnly: true };
  await mount('CapabilityTreeList', { ...props, nodes: original });
  await page.getByRole('button', { name: /^open/ }).click();
  assert.deepEqual(await page.locator('.rowSelect .name').allTextContents(), ['other']);
  await mount('CapabilityTreeList', { ...props, nodes: [original[0]], revealMatchingSkills: true });
  await page.locator('.rowSelect .name').filter({ hasText: 'unknown-local' }).waitFor();
  assert.deepEqual(await page.locator('.rowSelect .name').allTextContents(), ['unknown-local']);
  assert.equal(await page.getByRole('button', { name: /^closed/ }).getAttribute('aria-expanded'), 'true');
  await mount('CapabilityTreeList', { ...props, nodes: original });
  await page.locator('.rowSelect .name').filter({ hasText: 'other' }).waitFor();
  assert.deepEqual(await page.locator('.rowSelect .name').allTextContents(), ['other']);
  assert.equal(await page.getByRole('button', { name: /^closed/ }).getAttribute('aria-expanded'), 'false');
});
test('deep nesting caps actual indentation and stays within 320/390px in light/dark/contrast', async () => {
  let node = group([row('project-only', { name: '长名称'.repeat(100) })], { id: 'deep', depth: 8 });
  for (let depth = 7; depth >= 0; depth--) node = group([], { id: `depth-${depth}`, depth, children: [node], allRows: node.allRows, stats: node.stats });
  await mount('CapabilityTreeList', { nodes: [node], selectedId: null, editable: true });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme, contrast: 'more' });
      const bounds = await page.locator('.rowSelect').evaluate(el => ({ padding: getComputedStyle(el).paddingInlineStart, right: el.getBoundingClientRect().right, viewport: innerWidth }));
      assert.equal(bounds.padding, '56px');
      assert.ok(bounds.right <= bounds.viewport);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
  }
});
test('empty results expose caller-provided text', async () => {
  await mount('CapabilityTreeList', { nodes: [], selectedId: null, editable: false, emptyText: '没有结果' });
  assert.equal(await page.locator('#root').innerText(), '没有结果');
});
test('bidirectional sticky stacks passed headers at top and upcoming headers at bottom', async () => {
  await page.setViewportSize({ width: 900, height: 600 });
  const makeRows = (prefix, count) => Array.from({ length: count }, (_, i) => row('inherited', { id: `${prefix}-${i}`, name: `${prefix}-${i}` }));
  const nodes = [
    group(makeRows('g0', 6), { id: 'g0', label: '本项目专属', nodeKind: 'project-only', depth: 0 }),
    group(makeRows('g1', 12), { id: 'g1', label: '继承自全局', nodeKind: 'scope', depth: 0 }),
    group(makeRows('g2', 8), { id: 'g2', label: '本地技能', nodeKind: 'source', depth: 1 }),
    group(makeRows('g3', 8), { id: 'g3', label: 'npm:pi-lens', nodeKind: 'source', depth: 1 }),
  ];
  await page.evaluate(() => {
    const r = document.getElementById('root');
    r.style.height = '300px';
    r.style.overflow = 'auto';
  });
  await mount('CapabilityTreeList', { nodes, selectedId: null, editable: true });
  await page.evaluate(() => { document.getElementById('root').scrollTop = 320; });
  await page.waitForTimeout(30);
  const rects = await page.evaluate(() => {
    const box = document.getElementById('root').getBoundingClientRect();
    return Array.from(document.querySelectorAll('.groupHeading')).map(el => ({
      text: el.textContent.trim(),
      top: Math.round(el.getBoundingClientRect().top - box.top),
      bottom: Math.round(box.bottom - el.getBoundingClientRect().bottom),
    }));
  });
  // Top two headers stack at 0px and 30px; bottom two dock flush at 30px and 0px from bottom.
  assert.equal(rects[0].top, 0);
  assert.equal(rects[1].top, 30);
  assert.equal(rects[2].bottom, 30);
  assert.equal(rects[3].bottom, 0);
  // Expanding a collapsed bottom-docked group automatically scrolls its first item into view.
  const collapsedNodes = [
    group(makeRows('g0', 12), { id: 'g0', label: '本项目专属', nodeKind: 'project-only', depth: 0 }),
    group(makeRows('g1', 12), { id: 'g1', label: '继承自全局', nodeKind: 'scope', depth: 0 }),
    group(makeRows('g2', 8), { id: 'g2', label: '底部折叠组', nodeKind: 'source', depth: 1, defaultCollapsed: true }),
  ];
  await mount('CapabilityTreeList', { nodes: collapsedNodes, selectedId: null, editable: true });
  await page.evaluate(() => { document.getElementById('root').scrollTop = 0; });
  await page.getByRole('button', { name: /底部折叠组.*8\s*\/\s*8/ }).click();
  await page.waitForFunction(() => {
    const root = document.getElementById('root');
    const first = Array.from(root.querySelectorAll('.rowSelect')).find(el => el.textContent.includes('g2-0'));
    if (!first) return false;
    const box = root.getBoundingClientRect();
    const rect = first.getBoundingClientRect();
    return root.scrollTop > 0 && rect.top >= box.top && rect.bottom <= box.bottom;
  }, { }, { timeout: 5000 });
  const revealed = await page.evaluate(() => {
    const box = document.getElementById('root').getBoundingClientRect();
    const first = Array.from(document.querySelectorAll('.rowSelect')).find(el => el.textContent.includes('g2-0'));
    if (!first) return null;
    const rect = first.getBoundingClientRect();
    return { scrollTop: Math.round(document.getElementById('root').scrollTop), visible: rect.top >= box.top && rect.bottom <= box.bottom };
  });
  assert.ok(revealed && revealed.scrollTop > 0 && revealed.visible, `expected revealed item in view, got ${JSON.stringify(revealed)}`);
  await page.evaluate(() => {
    const r = document.getElementById('root');
    r.style.height = '';
    r.style.overflow = '';
  });
});
