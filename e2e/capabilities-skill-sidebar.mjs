import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [box, port] = process.argv.slice(2);
assert.ok(box && /^\d+$/.test(port) && port !== '30142');
const cwd = `${box}/a/demo`, base = `http://127.0.0.1:${port}`;
const directPath = `${cwd}/.pi/skills/work/unknown-local.md`;
const original = readFileSync(directPath, 'utf8');
const screenshots = process.env.SKILL_SIDEBAR_SCREENSHOTS;
if (screenshots) mkdirSync(screenshots, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const capture = async name => { if (screenshots) await page.screenshot({ path: join(screenshots, name) }); };
  page.setDefaultTimeout(15000);
  await page.route('**/*', route => route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort());
  await page.goto(`${base}/?session=fixture-a`, { timeout: 120000, waitUntil: 'domcontentloaded' });
  const project = page.locator('[data-row-key^="group:"]').first();
  await project.hover({ timeout: 60000 });
  await project.locator('button[aria-haspopup="menu"]').click();
  await page.getByText('管理项目能力', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '项目能力', exact: true });
  await dialog.getByLabel('查看项目').selectOption(cwd, { timeout: 30000 });
  const list = dialog.getByRole('complementary', { name: '技能列表' });
  const heading = (kind, label) => list.locator(`[data-node-kind="${kind}"]`).filter({ has: page.getByText(label, { exact: true }) });
  const projectHeader = heading('scope', '本项目专属');
  await projectHeader.getByText('目录 0/4', { exact: true }).waitFor({ timeout: 30000 });
  await projectHeader.getByText('技能 5/6', { exact: true }).waitFor();
  const global = heading('scope', '全局来源');
  await global.getByText('技能 5/5', { exact: true }).waitFor().catch(async error => {
    throw new Error(`Unexpected global catalog:\n${await list.innerText()}`, { cause: error });
  });
  await global.getByText('目录 0/1', { exact: true }).waitFor();
  for (const label of ['work', 'nested', 'original', 'alpha/review', 'beta/review']) await heading('directory', label).waitFor();
  assert.equal(await list.locator('[data-node-kind="category"]').count(), 0);
  assert.equal(await list.getByText(/^(?:本地技能|vendor|skills|目录 0\/0)$/).count(), 0);
  const npm = heading('package', '@fixture/skill-suite');
  await npm.getByText('技能 2/2', { exact: true }).waitFor();
  await npm.locator('button[aria-expanded="false"]').click();
  for (const name of ['npm-main', 'npm-vendor']) await list.getByTitle(new RegExp(`^${name} ·`)).waitFor();
  await capture('00-package-expanded.png');
  await npm.locator('button[aria-expanded="true"]').click();
  await projectHeader.locator('button[aria-expanded="false"]').click();
  await list.getByTitle(/^jy-image-video ·/).waitFor();
  assert.equal(await list.getByTitle(/^unknown-local ·/).count(), 0);
  await capture('01-desktop-directories.png');
  console.log('PASS desktop: npm flattening, nearest directories, disambiguation, counts and scope-owned skills');

  const search = list.getByRole('searchbox');
  const patches = [];
  page.on('request', request => { if (request.method() === 'PATCH' && new URL(request.url()).pathname === '/api/miro/project-overrides') patches.push(request.postDataJSON()); });
  await search.fill('unknown-local');
  await projectHeader.getByText('技能 0/1', { exact: true }).waitFor();
  await list.getByTitle(/^unknown-local ·/).waitFor();
  assert.equal(await list.getByTitle(/^jy-image-video ·/).count(), 0);
  // Skills have no project switch: the scope group renders no switch while filtering, and its
  // policy controls are disabled with the reason. The manual-only fixture stays at 0/1 because
  // the SDK does not advertise it to the model — nothing on the web side can change that.
  assert.equal(await projectHeader.getByRole('switch').count(), 0, 'no switch on a skill scope group');
  const policy = list.getByRole('group', { name: '本项目专属组内策略' });
  await policy.waitFor();
  assert.match(await policy.innerText(), /当前范围没有可切换技能/);
  assert.equal(await policy.getByRole('checkbox', { name: '启用', exact: true }).isDisabled(), true);
  await list.getByTitle(/^unknown-local ·/).click();
  const badge = dialog.getByRole('region', { name: '技能详情' }).locator('[data-manual-only]');
  await badge.waitFor();
  assert.equal(await badge.innerText(), '仅手动调用');
  assert.equal(await dialog.getByRole('switch', { name: 'unknown-local 在本项目启用', exact: true }).count(), 0);
  await projectHeader.getByText('技能 0/1', { exact: true }).waitFor();
  await capture('02-search-readonly.png');
  await search.clear();
  await projectHeader.getByText('技能 5/6', { exact: true }).waitFor();
  await list.getByTitle(/^jy-image-video ·/).waitFor();
  assert.equal(await list.getByTitle(/^unknown-local ·/).count(), 0, 'search clear restores originally closed group');
  assert.deepEqual(patches, [], 'no skill write was attempted');
  console.log('PASS search: leaf shown, no switch for skills, manual-only reported as loaded-but-manual, counts unchanged, zero PATCH, fold state restored');

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await list.evaluate(el => el.scrollWidth > el.clientWidth), false, 'mobile list must not overflow horizontally');
  await capture('03-mobile.png');
  console.log('PASS mobile: 390px without horizontal overflow');
  await page.setViewportSize({ width: 1440, height: 900 });
  await search.fill('unknown-local');
  await list.getByTitle(/^unknown-local ·/).click();
  const detail = dialog.getByRole('region', { name: '技能详情' });
  const sourcePath = detail.getByTitle(directPath, { exact: true });
  await sourcePath.waitFor();
  assert.equal(await sourcePath.innerText(), directPath);
  assert.equal(await sourcePath.evaluate(el => getComputedStyle(el).whiteSpace), 'normal', 'full path wraps in details');
  await dialog.getByRole('tab', { name: /^子代理/ }).click();
  await dialog.getByRole('complementary', { name: '子代理列表' }).getByTitle(/^helper ·/).click();
  const role = dialog.getByRole('region', { name: '子代理详情' });
  await role.getByRole('tab', { name: /^技能/ }).click();
  const panel = role.getByRole('tabpanel', { name: /^技能/ });
  for (const name of ['@fixture/skill-suite', 'alpha/review', 'beta/review', 'work', 'nested', 'original']) {
    await panel.getByRole('group', { name, exact: true }).waitFor({ state: 'attached' });
  }
  assert.equal(await panel.getByRole('group', { name: '本地技能', exact: true }).count(), 0);
  assert.equal(readFileSync(directPath, 'utf8'), original);
  console.log('PASS shared role selector and full path in details; fixture skill file unchanged');
} finally { await browser.close(); }
