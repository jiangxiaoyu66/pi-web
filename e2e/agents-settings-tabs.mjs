// Reuses the existing 30142 listener. All API requests after authentication are mocked.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { authenticateLocalContext, localBrowserAuth } from './local-server-auth.mjs';
const base = process.env.E2E_BASE_URL || 'http://127.0.0.1:30142', cwd = '/fixture/tabs', id = 'tabs-fixture';
const make = (name, scope) => ({ name, displayName: name, scope, filePath: `/fixture/${scope}/${name}.md`, enabled: true, tools: ['read'], systemPrompt: 'Fixture prompt', description: 'Fixture', loadSkills: true, loadExtensions: true, promptMode: 'append', inheritContext: false, runInBackground: false });
let profiles = [make('editable', 'global'), make('readonly', 'builtin')];
const writes = [];
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
try {
  const context = await browser.newContext({ ...localBrowserAuth(base), serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });
  await authenticateLocalContext(context, base);
  await context.addInitScript(() => localStorage.setItem('pi-locale', 'en'));
  await context.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const json = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    if (req.method() !== 'GET') writes.push({ path, body: req.postDataJSON() });
    if (path === '/api/subagents/profiles') {
      if (req.method() === 'GET') return json({ profiles });
      const body = req.postDataJSON();
      // Mirror the real route's omission/preserve, []/empty, null/delete semantics.
      const profile = { ...profiles[0], ...body.profile, scope: body.scope };
      for (const kind of ['skills', 'extensions']) if (profile[kind] === null) delete profile[kind];
      profiles[0] = profile;
      return json({ profile });
    }
    if (path === '/api/subagents/settings') return json({ enabled: true, maxConcurrent: 10 });
    if (path === '/api/skills') return json({ skills: [{ name: 'global-skill', filePath: '/fixture/skill/SKILL.md', baseDir: '/fixture/skill', description: '', sourceInfo: { scope: 'user' } }], excluded: [] });
    if (path === '/api/plugins') return json({ packages: [], standaloneExtensions: [{ name: 'fixture-extension', scope: 'global', kind: 'extension', path: '/fixture/ext.ts', enabled: true }], diagnostics: [] });
    if (path === '/api/tools/settings') return json({ builtinTools: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'] });
    if (path === '/api/models') return json({ models: [], modelList: [] });
    if (path === '/api/sessions') return json({ sessions: [{ id, cwd, path: '/fixture/session.jsonl', name: 'Fixture', created: new Date().toISOString(), modified: new Date().toISOString(), messageCount: 1, firstMessage: 'Fixture' }], runningSessionIds: [] });
    if (path === `/api/sessions/${id}`) {
      const timestamp = new Date().toISOString();
      const message = { role: 'user', content: 'Fixture' };
      const entry = { type: 'message', id: 'abc12345', parentId: null, timestamp, message };
      return json({ sessionId: id, filePath: '/fixture/session.jsonl', info: { id, cwd, name: 'Fixture', path: '/fixture/session.jsonl', created: timestamp, modified: timestamp, messageCount: 1, firstMessage: 'Fixture' }, leafId: entry.id, tree: [{ entry, children: [] }], context: { messages: [message], entryIds: [entry.id], hasMore: false, leafId: entry.id }, totalActiveMs: 0 });
    }
    if (path === '/api/sessions/ui-state') return json({ state: { version: 1, revision: 0, pinned: [], archived: [], projectOrder: [], projectNames: {}, readTimes: {} } });
    if (path === '/api/project-trust') return json({ trusted: true, decision: true, requiresTrust: false });
    if (path === '/api/worktrees') return json({ projectRoot: cwd, projectKey: cwd, isGit: false, isTopLevel: true, currentWorktreePath: cwd, worktrees: [] });
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: ': idle\n\n' });
    return json({ entries: [], files: [], sessions: [], runningSessionIds: [], success: true });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => console.error('PAGE ERROR', error.stack));
  await page.goto(`${base}/?session=${id}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Settings', exact: true }).click({ timeout: 60000 });
  const dialog = page.getByRole('dialog');
  assert.match(await dialog.ariaSnapshot(), /button "Sub-agents"/);
  await dialog.getByRole('button', { name: /^Sub-?agents$/, exact: true }).click();
  await dialog.locator('.config-sidebar-item').filter({ hasText: 'editable' }).click();
  assert.equal(await dialog.getByRole('tab').count(), 5);
  await dialog.getByRole('tab', { name: '系统提示词' }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await dialog.getByRole('tab', { name: '模型', exact: true }).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('End');
  assert.equal(await dialog.getByRole('tab', { name: '扩展', exact: true }).getAttribute('aria-selected'), 'true');
  for (const [kind, label] of [['skills', '技能'], ['extensions', '扩展']]) {
    await dialog.getByRole('tab', { name: label, exact: true }).click();
    const mode = dialog.getByLabel(`${kind}名单模式`);
    assert.equal(await mode.inputValue(), 'all');
    await mode.selectOption('list');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.getByRole('button', { name: 'Saved', exact: true }).waitFor();
    assert.deepEqual(writes.at(-1).body.profile[kind], []);
    assert.equal(await mode.inputValue(), 'list');
    await mode.selectOption('all');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.getByRole('button', { name: 'Saved', exact: true }).waitFor();
    assert.equal(await mode.inputValue(), 'all');
    assert.equal(writes.at(-1).body.profile[kind], null);
    await dialog.getByLabel(`${kind}手动名称`).fill('authored-name');
    await dialog.getByRole('button', { name: '添加名称', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.getByRole('button', { name: 'Saved', exact: true }).waitFor();
    assert.deepEqual(writes.at(-1).body.profile[kind], ['authored-name']);
    assert.equal(await mode.inputValue(), 'list');
  }
  await dialog.locator('.config-sidebar-item').filter({ hasText: 'readonly' }).click();
  await dialog.getByRole('tab', { name: '技能', exact: true }).click();
  assert.equal(await dialog.getByLabel('skills名单模式').isDisabled(), true);
  console.log('PASS five tabs, keyboard, named/empty/null list payloads and mocked reload, builtin read-only; every API intercepted (real persistence also tested in lists-api)');
} finally { await browser.close(); }
