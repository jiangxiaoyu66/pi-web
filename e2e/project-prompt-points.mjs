// Run only against a synthetic fixture with the Alpha/Bravo project picker.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [url, screenshots] = process.argv.slice(2);
assert.ok(url && screenshots);
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 930 }, serviceWorkers: 'block' });
  const origin = new URL(url).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('heading', { name: '项目提示词 · 合成数据演示' }).waitFor();
  const comparison = page.getByRole('region', { name: '填充前后对照' });
  const point = (side, name) => comparison.getByRole('button', { name: `${side}：${name}`, exact: true });
  const detail = page.getByRole('region', { name: '填充点详情' });
  const left = point('填充前', '附加指令');
  const right = point('填充后', '附加指令');
  const literal = 'Keep {example} and ${HOME} literal.\nReview both lines before publishing.';
  assert.equal(await left.textContent(), '〔附加指令〕');
  assert.ok((await right.textContent()).includes(literal));
  const box = locator => locator.boundingBox();
  const [l, r] = await Promise.all([box(left), box(right)]);
  assert.ok(r.x > l.x && Math.abs(l.y - r.y) < 2, 'desktop rows align across columns');
  await left.click();
  assert.match(await detail.innerText(), /\.pi\/APPEND_SYSTEM\.md/);
  assert.equal((await detail.locator('pre').textContent()).trimEnd(), literal);
  assert.equal(await right.getAttribute('aria-pressed'), 'true');
  await point('填充后', '项目指令').click();
  assert.match(await detail.innerText(), /AGENTS\.md/);
  assert.equal((await detail.locator('pre').textContent()).trimEnd(), literal);
  assert.equal(await point('填充前', '项目指令').getAttribute('aria-pressed'), 'true');
  await page.screenshot({ path: join(screenshots, 'desktop.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 850 });
  await comparison.evaluate(el => { el.scrollTop = 0; });
  const [ml, mr] = await Promise.all([box(left), box(right)]);
  assert.ok(mr.y > ml.y && Math.abs(mr.x - ml.x) < 2, 'mobile stacks the same source pair');
  assert.equal(await comparison.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
  await right.click();
  assert.match(await detail.innerText(), /\.pi\/APPEND_SYSTEM\.md/);
  await page.screenshot({ path: join(screenshots, 'mobile.png'), fullPage: true });

  // Scroll the one shared viewport: both columns move by exactly the same distance.
  await page.setViewportSize({ width: 1100, height: 530 });
  await comparison.evaluate(el => { el.scrollTop = 0; });
  const [a, b] = await Promise.all([box(left), box(right)]);
  const scrolled = await comparison.evaluate(el => { el.scrollTop = 48; return el.scrollTop; });
  const [c, d] = await Promise.all([box(left), box(right)]);
  assert.ok(scrolled > 0 && Math.abs(a.y - c.y - scrolled) < 2 && Math.abs(b.y - d.y - scrolled) < 2);

  const picker = page.getByRole('combobox');
  await picker.selectOption('bravo');
  await page.getByText('Bravo fixture: only use the sample dataset.').waitFor();
  assert.equal(await left.count(), 0);
  assert.equal(await detail.count(), 0);
  await picker.selectOption('alpha');
  await left.waitFor();
  assert.equal(await right.getAttribute('aria-pressed'), 'false');
  console.log('PASS: desktop alignment and shared scroll, mobile pairing, both-side clicks and project isolation');
} finally {
  await browser.close();
}
