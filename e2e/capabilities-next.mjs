import assert from 'node:assert/strict';
// STALE (2026-11): the two skill scenarios below drive the retired three-state policy UI
// (`按用途`, `未分类组内策略`, `prototype` reserved-key rejection) and expect a project skill
// switch to write. Skills now follow Pi's own configuration (no web switch; a skills PATCH is
// refused with 410), so `skills.sample` assertions describe behaviour that no longer exists.
// The role/agent scenarios in this file remain valid. Read-only skill counterpart:
// e2e/capabilities-switches.mjs. Not rewritten here on purpose.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const [box, port] = process.argv.slice(2);
const base = `http://127.0.0.1:${port}`;
const a = `${box}/a/demo`, b = `${box}/b/demo`, agent = `${box}/agent`;
assert.ok(port !== '30142' && /^\d+$/.test(port) && existsSync(`${a}/.pi/agents/helper.md`));
const out = process.env.NEXT_CAPABILITIES_RESULTS_DIR ?? 'docs/qa/project-capabilities/next';
mkdirSync(out, { recursive: true });
const original = `${agent}/agents/qa-inherited.md`, local = cwd => `${cwd}/.pi/agents/qa-inherited.md`;
const inherited = '---\nname: qa-inherited\ndescription: QA inherited role\ntools: [read, ext:qa-good]\ndisallowed_tools: [ext:qa-deny]\nextensions: [qa-extension]\nskills: []\nload_skills: false\ncodemode: off\nmcp: on\nmax_turns: 4\npersist_session: true\n---\nInherited prompt marker.\n';
const plugin = `${a}/qa-plugin`;
mkdirSync(`${agent}/agents`, { recursive: true });
mkdirSync(plugin, { recursive: true });
writeFileSync(original, inherited);
writeFileSync(`${plugin}/package.json`, JSON.stringify({ name: 'qa-local-plugin', version: '1.0.0', description: 'QA package detail marker' }));
writeFileSync(`${a}/.pi/settings.json`, JSON.stringify({ packages: [plugin] }));
writeFileSync(`${agent}/trust.json`, JSON.stringify({ [a]: true, [b]: true }));
// The SDK accepts this skill name; the overrides API rejects it as a reserved key.
mkdirSync(`${a}/.pi/skills/prototype`, { recursive: true });
writeFileSync(`${a}/.pi/skills/prototype/SKILL.md`, '---\nname: prototype\ndescription: QA rejected policy key\n---\nFixture only.\n');
for (const [cwd, tag] of [[a, 'ALPHA'], [b, 'BRAVO']]) {
  writeFileSync(`${cwd}/AGENTS.md`, `QA_CONTEXT_${tag}\n`);
  writeFileSync(`${cwd}/.pi/SYSTEM.md`, `QA_PREAMBLE_${tag}\n`);
  writeFileSync(`${cwd}/.pi/APPEND_SYSTEM.md`, `QA_ADDENDUM_${tag}\n`);
}
const results = [];
function log(test, status, detail = '') {
  results.push({ test, status, detail });
  console.log(status, test, detail);
  writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2) + '\n');
}
class Pending extends Error {}
async function check(test, run) {
  try { log(test, 'PASS', await run()); }
  catch (err) { log(test, err instanceof Pending ? 'PENDING_UI' : 'FAIL', String(err.message).split('\n').filter(x => x && !x.startsWith('Call log:')).slice(0, 3).join(' | ').replaceAll(box, '<temp>')); }
}
async function json(endpoint, cwd) {
  const res = await fetch(`${base}/api/${endpoint}?${new URLSearchParams({ cwd })}`);
  assert.equal(res.status, 200, endpoint);
  return res.json();
}
function verifyPrompt(data, tag, opposite) {
  for (const id of ['preamble', 'addendum', 'context']) {
    assert.ok(data.parts.find(part => part.id === id)?.text.includes(`QA_${id.toUpperCase()}_${tag}`));
  }
  assert.ok(!data.assembled.includes(opposite));
}
await check('真实 GET：前后提示词与同名 cwd 夹具', async () => {
  verifyPrompt(await json('miro/project-prompt', a), 'ALPHA', 'BRAVO');
  verifyPrompt(await json('miro/project-prompt', b), 'BRAVO', 'ALPHA');
});
await check('真实 GET：继承角色可在两个项目发现', async () => {
  for (const cwd of [a, b]) {
    const role = (await json('subagents/profiles', cwd)).profiles.find(p => p.name === 'qa-inherited');
    assert.equal(role?.scope, 'global');
    assert.ok(!existsSync(local(cwd)));
  }
});
await check('真实 GET：本地插件仅在 A', async () => {
  assert.ok((await json('plugins', a)).packages.some(p => p.source === plugin && p.scope === 'project'));
  assert.ok(!(await json('plugins', b)).packages.some(p => p.source === plugin));
});
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', hasTouch: true, serviceWorkers: 'block' });
  const writes = [];
  await context.route('**/*', r => {
    const req = r.request(), url = new URL(req.url());
    if (url.origin !== base) return r.abort();
    if (url.pathname === '/api/subagents/profiles' && req.method() !== 'GET') writes.push({ method: req.method(), body: req.postDataJSON() });
    return r.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const dialog = page.getByRole('dialog', { name: '项目能力', exact: true });
  const category = name => dialog.getByRole('group', { name: '能力分类', exact: true }).getByRole('button', { name });
  const picker = dialog.getByRole('group', { name: '项目范围', exact: true }).getByRole('combobox');
  async function open() {
    await page.goto(`${base}/?session=fixture-a`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    const group = page.locator('[data-row-key^="group:"]').first();
    await group.hover({ timeout: 30000 });
    await group.locator('button[aria-haspopup="menu"]').click();
    await page.getByText('管理项目能力', { exact: true }).click();
    await select(a);
  }
  async function select(root) {
    const option = picker.locator('option').filter({ hasText: root });
    await option.waitFor({ state: 'attached' });
    assert.equal(await option.count(), 1, '同名项目须显示可辨认路径');
    const value = await option.getAttribute('value');
    assert.notEqual(value, null);
    await picker.selectOption(value);
    assert.equal(await picker.inputValue(), value);
  }
  async function probe(locator, reason) {
    await dialog.getByRole('status').waitFor({ state: 'hidden' }).catch(() => {});
    if (!(await locator.count())) throw new Pending(reason);
    return locator.first();
  }
  async function measure(l) {
    const rect = await l.boundingBox();
    assert.ok(rect);
    const { width, height } = page.viewportSize();
    assert.ok(rect.x >= -1 && rect.y >= -1 && rect.x + rect.width <= width + 1 && rect.y + rect.height <= height + 1, '弹窗超出视口');
    assert.ok(await l.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '横向溢出');
    return Object.fromEntries(Object.entries(rect).map(([k, v]) => [k, Math.round(v)]));
  }
  const sizes = [[1440, 900], [768, 800], [390, 844], [320, 640]];
  const capabilityBoxes = new Map();
  const surface = page.getByRole('dialog', { name: 'Settings', exact: true }).locator('.settings-dialog-surface');
  await check('尺寸对照准备：打开两种面板，窄屏触摸关闭项目能力', async () => {
    await open();
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      capabilityBoxes.set(width, await measure(dialog));
    }
    await dialog.getByRole('button', { name: '关闭', exact: true }).tap();
    await dialog.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await surface.waitFor();
  });
  for (const [width, height] of sizes) {
    await check(`同视口尺寸：${width}×${height}`, async () => {
      await page.setViewportSize({ width, height });
      const capability = capabilityBoxes.get(width);
      assert.ok(capability, '弹窗尺寸前置未完成');
      const settings = await measure(surface);
      for (const dimension of ['width', 'height']) assert.ok(Math.abs(capability[dimension] - settings[dimension]) <= 1, `${dimension}: ${capability[dimension]} vs ${settings[dimension]}`);
      return { capability, settings, widthDelta: capability.width - settings.width, heightDelta: capability.height - settings.height };
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await check('插件详情：真实项目记录、同名项目不串', async () => {
    await open();
    await (await probe(category(/^插件(?:\s|$)/), '项目能力未接入插件分类')).click();
    const row = dialog.getByRole('button', { name: /qa-(local-)?plugin/ });
    await row.click();
    await dialog.getByText(/QA package detail marker|1\.0\.0/).first().waitFor();
    await select(b);
    await dialog.getByRole('status').waitFor({ state: 'hidden' });
    assert.equal(await row.count(), 0);
  });
  await check('提示词详情：前后与同名项目往返', async () => {
    await open();
    const prompt = category(/提示词/);
    await (await probe(prompt, '项目能力未接入项目提示词预览')).click();
    for (const [cwd, tag, opposite] of [[a, 'ALPHA', 'BRAVO'], [b, 'BRAVO', 'ALPHA'], [a, 'ALPHA', 'BRAVO']]) {
      await select(cwd);
      const panel = dialog.getByRole('region', { name: '项目系统提示词', exact: true });
      await panel.waitFor();
      const preview = panel.getByRole('button', { name: '项目预演', exact: true });
      const comparison = panel.getByRole('region', { name: '填充前后对照' });
      await preview.or(comparison).first().waitFor();
      if (await preview.isVisible() && await preview.getAttribute('aria-pressed') === 'false') await preview.click();
      await comparison.getByRole('button', { name: '填充前：项目开场', exact: true }).waitFor();
      await comparison.getByRole('button', { name: '填充后：项目指令', exact: true }).click();
      await dialog.getByRole('region', { name: '填充点详情' }).getByText('来源：AGENTS.md', { exact: true }).waitFor();
      await dialog.getByText(new RegExp(`QA_CONTEXT_${tag}`)).first().waitFor();
      const visible = await dialog.innerText();
      for (const part of ['PREAMBLE', 'ADDENDUM', 'CONTEXT']) assert.ok(visible.includes(`QA_${part}_${tag}`));
      assert.ok(!visible.includes(`QA_CONTEXT_${opposite}`));
    }
  });
  async function applyBatch(batch, label, name) {
    const accept = confirmation => confirmation.accept();
    page.on('dialog', accept);
    try {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === `${base}/api/miro/project-overrides` && r.request().method() === 'PATCH' && r.request().postDataJSON().name === name),
        batch.getByRole(label === '恢复继承' ? 'button' : 'checkbox', { name: label, exact: true }).click(),
      ]);
      return response;
    } finally { page.off('dialog', accept); }
  }
  await check('用途分组及批量策略：仅本项目写入，汇总只读', async () => {
    await open();
    await category(/^Skill /).click();
    const list = dialog.getByRole('region', { name: 'Skill 列表' });
    await dialog.getByRole('tab', { name: '按用途', exact: true }).click();
    await list.locator('summary').filter({ hasText: '未分类' }).waitFor();
    await dialog.getByRole('searchbox').fill('sample');
    const batch = list.getByRole('group', { name: '未分类组内策略' });
    for (const [label, expected] of [['停用', false], ['启用', true], ['恢复继承', undefined]]) {
      const response = await applyBatch(batch, label, 'sample');
      assert.ok(response.ok());
      assert.deepEqual(response.request().postDataJSON(), { cwd: a, kind: 'skills', name: 'sample', enabled: expected ?? null });
      await list.getByRole('status').filter({ hasText: /更新 1 · 失败 0/ }).waitFor();
      assert.equal((await json('miro/project-overrides', a)).skills.sample, expected);
      assert.equal((await json('miro/project-overrides', b)).skills.sample, undefined);
    }
    await picker.selectOption({ value: '-1' });
    assert.equal(await list.getByRole('checkbox').count(), 0);
  });
  await check('批量部分失败：真实 API 拒绝保留键，继续写入可用条目', async () => {
    await open();
    await category(/^Skill /).click();
    const list = dialog.getByRole('region', { name: 'Skill 列表' });
    await list.getByRole('button', { name: 'prototype', exact: true }).waitFor();
    await dialog.getByRole('searchbox').fill('项目');
    await list.getByRole('button', { name: 'sample', exact: true }).waitFor();
    await dialog.getByRole('tab', { name: '按来源' }).click();
    const group = list.getByRole('group', { name: '项目组内策略' });
    assert.match(await group.innerText(), /筛选匹配 2 项/);
    const response = await applyBatch(group, '停用', 'prototype');
    assert.equal(response.status(), 400);
    const report = list.getByRole('status').filter({ hasText: /更新 1 · 失败 1/ });
    await report.getByText('prototype', { exact: true }).waitFor();
    assert.match(await report.innerText(), /Invalid project or override/);
    assert.equal((await json('miro/project-overrides', a)).skills.sample, false);
    assert.equal((await json('miro/project-overrides', b)).skills.sample, undefined);
  });
  await check('继承代理自定义：取消无写入，保存落盘、刷新及隔离', async () => {
    await open();
    await category(/^子代理 /).click();
    const item = dialog.getByRole('region', { name: '子代理 列表' }).getByRole('button', { name: /qa-inherited/ });
    await item.click();
    const fields = dialog.getByRole('group', { name: '继承角色的项目字段覆盖' });
    await fields.waitFor();
    const customize = dialog.getByRole('region', { name: '子代理 详情' }).getByRole('button', { name: /自定义/ });
    await (await probe(customize, '继承角色详情尚无自定义入口')).click();
    const prompt = dialog.getByLabel('系统提示').filter({ visible: true });
    assert.equal(await fields.count(), 0, '完整副本编辑不与字段覆盖混合');
    await prompt.fill('QA cancelled draft');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(writes.length, 0, '取消不发送写请求');
    assert.ok(!existsSync(local(a)) && !existsSync(local(b)));
    assert.equal(readFileSync(original, 'utf8'), inherited);
    await customize.click();
    assert.ok((await prompt.inputValue()).includes('Inherited prompt marker'));
    await prompt.fill('QA saved project role');
    const response = page.waitForResponse(r => r.url().endsWith('/api/subagents/profiles') && ['POST', 'PUT'].includes(r.request().method()));
    await dialog.getByRole('button', { name: /保存/ }).filter({visible:true}).click();
    assert.ok((await response).ok());
    assert.equal(writes.at(-1).body.cwd, a);
    const inheritedProfile = (await json('subagents/profiles', b)).profiles.find(p => p.name === 'qa-inherited');
    const localProfile = (await json('subagents/profiles', a)).profiles.find(p => p.name === 'qa-inherited' && p.scope === 'project');
    const policy = ({ filePath, scope, systemPrompt, ...rest }) => rest;
    assert.deepEqual(policy(localProfile), policy(inheritedProfile));
    assert.match(readFileSync(local(a), 'utf8'), /QA saved project role/);
    assert.equal(readFileSync(original, 'utf8'), inherited);
    assert.ok(!existsSync(local(b)));
    await open();
    await category(/^子代理 /).click();
    await item.filter({ hasText: '(项目:' }).click();
    assert.equal(await prompt.inputValue(), 'QA saved project role');
    assert.equal(await fields.count(), 0);
    await item.filter({ hasText: '被遮蔽' }).click();
    assert.ok(!(await prompt.isEditable()));
    await select(b);
    await item.click();
    assert.match(await prompt.inputValue(), /Inherited prompt marker/);
    assert.equal(await prompt.isEditable(), false);
  });
} finally { await browser.close(); }
if (results.some(r => r.status === 'FAIL' || (process.env.REQUIRE_NEXT_UI === '1' && r.status === 'PENDING_UI'))) process.exitCode = 1;
