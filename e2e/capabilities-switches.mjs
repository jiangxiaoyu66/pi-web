import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

// Skills follow Pi's own configuration (no project switch on the web side). This is the
// read-only counterpart of the former switch test: the same fixture, the same list, group
// and detail surfaces, now asserting that no control can write a skill, that the manual-only
// state is reported as the SDK reports it, and that an agent switch in the same dialog
// still writes for real — the strength the old test had, moved to where toggling still exists.
const [box, port] = process.argv.slice(2);
const cwd = `${box}/a/demo`, base = `http://127.0.0.1:${port}`;
assert.ok(box && /^\d+$/.test(port) && port !== '30142');
assert.match(readFileSync(`${cwd}/.pi/skills/qa-other/SKILL.md`, 'utf8'), /Another fixture/);
assert.match(readFileSync(`${cwd}/.pi/skills/qa-manual/SKILL.md`, 'utf8'), /disable-model-invocation: true/);
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(15000);
  await page.route('**/*', route => route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort());
  const patches = [];
  page.on('request', request => {
    if (request.method() === 'PATCH' && new URL(request.url()).pathname === '/api/miro/project-overrides') patches.push(request.postDataJSON());
  });
  await page.goto(`${base}/?session=fixture-a`, { timeout: 120000, waitUntil: 'domcontentloaded' });
  const project = page.locator('[data-row-key^="group:"]').first();
  await project.hover({ timeout: 60000 });
  await project.locator('button[aria-haspopup="menu"]').click();
  await page.getByText('管理项目能力', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '项目能力', exact: true });
  await dialog.getByLabel('查看项目').selectOption(cwd, { timeout: 30000 });
  await dialog.getByText(/技能跟随 Pi 配置加载（与 pi CLI 一致）/, { exact: false }).waitFor();
  const skillList = dialog.getByRole('complementary', { name: '技能列表' });
  const detail = dialog.getByRole('region', { name: '技能详情' });
  await skillList.getByText('本项目专属', { exact: true }).click({ timeout: 30000 });
  const row = name => skillList.getByTitle(new RegExp(`^${name} ·`));
  await row('sample').waitFor();
  await row('qa-manual').waitFor();
  await row('qa-other').waitFor();

  // 1. No switch anywhere: not on a skill row, not on a scope group, not in the detail header.
  const before = patches.length;
  assert.equal(await skillList.getByRole('switch', { name: /^sample 启用$/ }).count(), 0, 'no row switch for a skill');
  assert.equal(await skillList.getByRole('switch', { name: /^qa-manual 启用$/ }).count(), 0);
  assert.equal(await skillList.getByRole('switch', { name: /^本项目专属 组内能力启用/ }).count(), 0, 'no group switch for a skill scope');
  const groupPolicy = skillList.getByRole('group', { name: '本项目专属组内策略' });
  await groupPolicy.waitFor();
  assert.equal(await groupPolicy.getByRole('checkbox', { name: '停用', exact: true }).isDisabled(), true);
  assert.equal(await groupPolicy.getByRole('checkbox', { name: '启用', exact: true }).isDisabled(), true);
  assert.equal(await groupPolicy.getByRole('button', { name: '恢复继承', exact: true }).isDisabled(), true);
  assert.match(await groupPolicy.innerText(), /当前范围没有可切换技能/);
  await groupPolicy.getByRole('checkbox', { name: '停用', exact: true }).click({ force: true });
  await groupPolicy.getByRole('button', { name: '恢复继承', exact: true }).click({ force: true });
  assert.equal(patches.length, before, 'disabled group policy writes nothing');

  // 2. Search still reveals a manual-only skill; it is reported as loaded but manual-only.
  const search = skillList.getByRole('searchbox');
  await search.fill('qa-manual');
  await row('qa-manual').click();
  await detail.getByRole('heading', { name: 'qa-manual', exact: true }).waitFor();
  const badge = detail.locator('[data-manual-only]');
  await badge.waitFor();
  assert.equal(await badge.innerText(), '仅手动调用');
  assert.match(await detail.innerText(), /已加载 · 仅手动调用（\/skill:qa-manual）/);
  assert.equal(await detail.getByRole('switch', { name: 'qa-manual 在本项目启用', exact: true }).count(), 0, 'no detail switch');
  assert.match(await detail.innerText(), /官方配置位置：.*settings\.json/);
  assert.equal(await detail.getByRole('button', { name: '在全局设置的技能面板修改 ↗', exact: true }).count(), 1);
  await search.clear();

  // 3. A regular skill reports "loaded, visible to the model" and its project config path.
  await row('sample').click();
  await detail.getByRole('heading', { name: 'sample', exact: true }).waitFor();
  await detail.locator('.skillState:not([data-manual-only])').waitFor();
  assert.equal(await detail.locator('.skillState').innerText(), '已加载');
  assert.match(await detail.innerText(), /已加载 · 模型可见/);
  assert.match(await detail.innerText(), /官方配置位置：\.pi\/settings\.json（skills）/);
  assert.equal(await detail.getByRole('switch', { name: 'sample 在本项目启用', exact: true }).count(), 0);
  assert.equal(await dialog.getByRole('radio').count(), 0, 'no three-state policy');

  // 4. The counts and the tab reflect the SDK facts: the manual-only skill is not "active".
  await skillList.getByText(/^技能 \d+\/\d+$/, { exact: false }).first().waitFor();
  assert.match(await dialog.getByRole('tab', { name: /^技能/ }).innerText(), /\d+\/\d+/);
  const scopeCounts = await skillList.getByLabel(/^已启用技能 \d+ \/ \d+$/).evaluateAll(els => els.map(el => el.getAttribute('aria-label')));
  assert.ok(scopeCounts.includes('已启用技能 2 / 3'), `project scope counts two visible of three (sample, qa-other; qa-manual is manual-only): ${scopeCounts.join(' | ')}`);

  // 5. The same dialog still writes a real switch for an agent: identical PATCH shape and persistence.
  await dialog.getByRole('tab', { name: /^子代理/ }).click();
  const agentList = dialog.getByRole('complementary', { name: '子代理列表' });
  await agentList.getByTitle(/^helper ·/).click();
  const agentDetail = dialog.getByRole('region', { name: '子代理详情' });
  const agentSwitch = agentDetail.getByRole('switch', { name: 'helper 在本项目启用', exact: true });
  await agentSwitch.waitFor();
  const original = await agentSwitch.getAttribute('aria-checked');
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'PATCH' && new URL(r.url()).pathname === '/api/miro/project-overrides'),
    agentSwitch.click(),
  ]);
  assert.ok(response.ok(), `agent toggle: HTTP ${response.status()}`);
  assert.deepEqual(response.request().postDataJSON(), { cwd, kind: 'agents', name: 'helper', enabled: original !== 'true' });
  await agentDetail.getByRole('switch', { name: 'helper 在本项目启用', checked: original !== 'true' }).waitFor();
  const stored = JSON.parse(readFileSync(`${cwd}/.pi/miro-project-overrides.json`, 'utf8'));
  assert.equal(stored.agents.helper, original !== 'true');
  assert.deepEqual(patches.filter(body => body.kind === 'skills'), [], 'no skill write was attempted in the whole run');
  console.log('PASS skills are read-only facts (no row/group/detail switch, manual-only reported as such, config path named, counts from the SDK); agent switch still writes for real');
} finally { await browser.close(); }
