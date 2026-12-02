// Run only against an isolated server with a seeded session and hidden skill fixture.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const { QA_BASE: base, QA_CWD: cwd, QA_SKILL: name } = process.env;
assert.ok(base && cwd && name && new URL(base).hostname === '127.0.0.1');
const sessions = await (await fetch(base + '/api/sessions')).json();
const session = sessions.sessions.find(s => s.cwd === cwd);
assert.ok(session);
const runtimeList = async () => (await (await fetch(base + '/api/skills?cwd=' + encodeURIComponent(cwd))).json()).skills;
const [fixture, ...others] = await runtimeList();
assert.ok(fixture?.name === name && fixture.filePath.startsWith(cwd + '/') && fixture.disableModelInvocation && !others.length,
  'Refusing writes: expected exactly one hidden fixture under the isolated QA directory');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(40000);
  await p.addInitScript(() => localStorage.setItem('pi-locale', 'en'));
  await p.goto(base + '/?session=' + session.id);
  const open = () => p.getByRole('button', { name: 'Skills', exact: true }).first().click();
  await open();
  const sw = p.getByRole('switch', { name: 'Load globally', exact: true });
  for (const enabled of [false, true]) {
    if (enabled) { await p.reload(); await open(); }
    const detail = p.getByRole('dialog').locator('.config-detail');
    await detail.getByText(fixture.filePath, { exact: false }).first().waitFor();
    assert.equal(await sw.getAttribute('aria-checked'), String(!enabled));
    const response = p.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/skills'));
    await sw.click();
    const r = await response;
    assert.equal(r.status(), 200, await r.text());
    await p.locator(`[role=switch][aria-label="Load globally"][aria-checked=${enabled}]`).waitFor();
    const list = await runtimeList();
    assert.equal(list.some(s => s.name === name), enabled);
    if (enabled) assert.equal(list.find(s => s.name === name).disableModelInvocation, true);
  }
  console.log('PASS: disable, refresh, restore, hidden state and runtime list');
} finally { await browser.close(); }
