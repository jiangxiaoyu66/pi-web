import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const [box, port] = process.argv.slice(2);
assert.ok(port && port !== '30142');
const base = `http://127.0.0.1:${port}`, cwd = `${box}/a/demo`;
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const p = await browser.newPage();
  p.on('dialog', d => d.accept());
  const dialog = p.getByRole('dialog', { name: '项目能力', exact: true });
  async function open() {
    await p.goto(`${base}/?session=fixture-a`, { timeout: 120000 });
    const group = p.locator('[data-row-key^="group:"]').first();
    await group.hover({ timeout: 60000 }).catch(async error => { console.error('PAGE', (await p.locator('body').innerText()).slice(0, 3000)); throw error; }); await group.locator('button[aria-haspopup="menu"]').click();
    await p.getByText('管理项目能力', { exact: true }).click();
    await dialog.getByLabel('查看项目').selectOption({ label: `demo · ${cwd}` });
    await dialog.locator('button[data-row]').first().waitFor({ timeout: 45000 });
  }
  await p.setViewportSize({ width: 1440, height: 900 });
  await open();
  assert.equal(await dialog.getByRole('tab', { name: '按用途' }).getAttribute('aria-selected'), 'true');
  assert.ok((await dialog.boundingBox()).width >= 1300);
  const first = dialog.locator('button[data-row]').first();
  await first.hover(); await first.focus();
  assert.ok(await first.getAttribute('title'));
  const parentSection = dialog.locator('section').filter({ has: p.locator('strong', {hasText: '跟随上级'}) }).last();
  const longRow = parentSection.locator('button[data-row]').filter({hasText:'global-ui-fixture-long-name'});
  await longRow.scrollIntoViewIfNeeded();
  for (const mode of ['hover','focus']) {
    await longRow[mode]();
    assert.ok(await longRow.evaluate(button => {
      const label = button.querySelector('span'); const range = document.createRange(); range.selectNodeContents(label);
      const box = button.getBoundingClientRect(); const lines = [...range.getClientRects()];
      return lines.length > 1 && lines.every(r => r.left >= box.left-1 && r.right <= box.right+1 && r.bottom <= box.bottom+1 && r.top >= box.top-1);
    }), `all wrapped text visible on ${mode}`);
  }
  await dialog.locator('section').filter({has: p.locator('strong', {hasText:'本项目'})}).last().locator('button[data-row]').filter({hasText:'sample'}).waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  await first.click();
  await dialog.getByRole('button', { name: /返回列表/ }).click();
  assert.ok(await first.isVisible());
  await p.setViewportSize({ width: 1440, height: 900 });
  console.log('PASS default purpose, expanded desktop width, item hover/focus title, mobile detail/back');
  for (const [kind, name] of [['Skill', 'sample'], ['子代理', 'helper'], ['MCP', 'local-server']]) {
    if (kind !== 'Skill') await dialog.getByRole('button', { name: new RegExp(`^${kind} `) }).click();
    await dialog.getByRole('searchbox').fill(name);
    const policy = dialog.getByRole('group', { name: /组内策略$/ }).first().getByRole('combobox');
    await policy.waitFor();
    assert.equal(await policy.locator('option[value="inherit"]').count(), 0, `${kind} group`);
    await dialog.locator('button[data-row]').filter({ hasText: name }).first().click();
    const choice = dialog.getByLabel(`${name} 项目选择`);
    assert.equal(await choice.locator('option[value="inherit"]').count(), 0, `${kind} item`);
    assert.equal(await choice.inputValue(), 'on');
    await choice.selectOption('off');
    await p.waitForFunction(() => document.querySelector('select[aria-label$="项目选择"]')?.value === 'off');
    await p.reload(); await open();
    if (kind !== 'Skill') await dialog.getByRole('button', { name: new RegExp(`^${kind} `) }).click();
    await dialog.getByRole('searchbox').fill(name);
    await dialog.locator('button[data-row]').filter({ hasText: name }).first().click();
    assert.equal(await dialog.getByLabel(`${name} 项目选择`).inputValue(), 'off');
    console.log(`PASS ${kind}: project-only item/group have no inherit; off persisted after refresh`);
  }
  const saved = JSON.parse(readFileSync(`${cwd}/.pi/miro-project-overrides.json`));
  assert.equal(saved.skills.sample, false); assert.equal(saved.agents.helper, false);
} finally { await browser.close(); }
