// Read-only validation against the existing dev server; never save/toggle a role.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { authenticateLocalContext } from './local-server-auth.mjs';
const base = process.env.CAP_DEV_BASE || 'http://127.0.0.1:30142';
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });
  await authenticateLocalContext(context, base);
  await context.route('**/*', route => route.request().method() === 'GET' ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  const group = page.locator('[data-row-key^="group:"]').first();
  await group.hover();
  await group.locator('[aria-haspopup="menu"]').click();
  await page.getByText('管理项目能力', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '项目能力', exact: true });
  await dialog.getByRole('tab', { name: /^子代理/ }).click();
  const list = dialog.getByRole('complementary', { name: /子代理\s*列表/ });
  await list.locator('button[title]').first().click();
  const detail = dialog.getByRole('region', { name: /子代理\s*详情/ });
  const tabs = detail.getByRole('tab');
  await detail.getByRole('tab', { name: '系统提示词', exact: true }).waitFor();
  assert.deepEqual(await tabs.allTextContents(), ['系统提示词', '模型', '技能', 'MCP', '扩展']);
  assert.equal(await tabs.first().getAttribute('aria-selected'), 'true');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const name of ['模型', '技能', 'MCP', '扩展']) {
      await detail.getByRole('tab', { name, exact: true }).click();
      assert.equal(await detail.getByLabel('角色说明', { exact: true }).isVisible(), false);
      assert.equal(await detail.locator('textarea[aria-label="系统提示词"]').isVisible(), false);
    }
    await tabs.last().focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await tabs.first().getAttribute('aria-selected'), 'true');
    await page.screenshot({ path: `/tmp/capabilities-prompt-tab-${width}.png` });
  }
  assert.deepEqual(errors, []);
  console.log('PASS prompt tab: order/default, four switches, keyboard wrap, desktop/mobile; no writes or page errors');
} finally { await browser.close(); }
