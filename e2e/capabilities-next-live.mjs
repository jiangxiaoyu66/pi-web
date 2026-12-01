// Read-only live UI. No traces, response bodies, unmasked pixels, or credentials saved.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { chromium } from 'playwright';
import { authenticateLocalContext } from './local-server-auth.mjs';

const out = 'docs/qa/project-capabilities/next', base = 'http://127.0.0.1:30142';
mkdirSync(out, { recursive: true });
const results = {};
const save = () => writeFileSync(`${out}/live.json`, JSON.stringify(results, null, 2) + '\n');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const target = realpathSync(process.env.ONEAI_CWD || `${homedir()}/Documents/oneai`);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  if (!process.env.PI_WEB_PASSWORD) throw new Error('LOGIN_REQUIRED');
  await authenticateLocalContext(context, base);
  results.authenticated = true;
  await context.route('**/*', r => new URL(r.request().url()).origin === base && r.request().method() === 'GET' ? r.continue() : r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Settings', exact: true }).waitFor();
  const groups = page.locator('[data-row-key^="group:"]');
  const sessions = await context.request.get(`${base}/api/sessions`, { maxRedirects: 0 });
  results.sessionRead = sessions.status();
  const data = sessions.ok() ? await sessions.json() : {};
  const targetProject = data.sessions?.find(s => s.projectRoot === target && s.projectKey);
  results.projectAvailable = Boolean(targetProject);
  for (const route of ['plugins', 'subagents/profiles', 'miro/project-prompt']) {
    const read = await context.request.get(`${base}/api/${route}`, { params: { cwd: target }, maxRedirects: 0 });
    results[route] = read.status();
  }
  if (!targetProject) {
    results.screenshot = 'SKIPPED: target project unavailable; user must open the project through normal UI';
  } else {
    const group = groups.and(page.locator(`[data-row-key=${JSON.stringify(`group:${targetProject.projectKey}`)}]`));
    await group.hover();
    await group.locator('button[aria-haspopup="menu"]').click();
    await page.getByText('管理项目能力', { exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '项目能力', exact: true });
    await dialog.waitFor();
    results.pluginsEntry = await dialog.getByRole('button', { name: /^插件(?:\s|$)/ }).count() > 0;
    results.promptEntry = await dialog.getByRole('button', { name: /提示词/ }).count() > 0;
    // Capture only the shell geometry, never real project content or names.
    const variant = results.pluginsEntry && results.promptEntry ? 'next' : 'baseline';
    const file = `30142-${variant}-shell.png`;
    const b = await dialog.boundingBox();
    await dialog.screenshot({ path: `${out}/${file}`, mask: [dialog.locator(':scope > *')], maskColor: '#999999', style: 'dialog::before,dialog::after{display:none!important}' });
    results.screenshot = { variant, file, width: Math.round(b.width), height: Math.round(b.height) };
  }
} catch {
  results.error = results.authenticated ? 'LIVE_UI_UNAVAILABLE' : 'LOGIN_OR_TARGET_REQUIRED';
  process.exitCode = 1;
} finally { save(); await browser.close(); }
