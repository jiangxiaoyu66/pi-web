// Reuse the dev listener. Every browser API except initial local authentication is mocked.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createJiti } from 'jiti';
import { chromium, expect } from 'playwright/test';
import { authenticateLocalContext, localBrowserAuth } from './local-server-auth.mjs';

const base = `http://127.0.0.1:${process.env.PI_WEB_E2E_PORT || 30142}`;
const artifacts = process.env.PI_WEB_E2E_ARTIFACTS || 'test-results/plugins-categories';
mkdirSync(artifacts, { recursive: true });
const { EMPTY_MCP_CATEGORIES, updateMcpCategories, parseMcpCategoriesRequest } =
  await createJiti(import.meta.url).import('../lib/mcp-categories.ts');
const cwd = '/tmp/pi-plugin-categories-fixture';
const sessionId = 'e2e-plugin-categories';
const timestamp = '2026-08-23T00:00:00.000Z';
const info = { id: sessionId, path: `/fixture/${sessionId}.jsonl`, cwd, name: 'Plugin category fixture', created: timestamp, modified: timestamp, messageCount: 1, firstMessage: 'Fixture' };
const state = { version: 1, revision: 0, pinned: [], archived: [], projectOrder: [], projectNames: {}, readTimes: {} };
const totals = { extensions: 0, skills: 0, prompts: 0, themes: 0 };
const packages = ['global', 'project'].map(scope => ({ source: `npm:qa-${scope}`, scope, disabled: false, filtered: false, canCheckForUpdates: false, installedPath: `${cwd}/${scope}`, counts: totals, resources: [], status: 'installed' }));
const trust = { requiresTrust: true, trusted: true, decision: true, decisionPath: cwd, inherited: false };
const mcpFiles = ['global', 'project'].map(scope => ({ scope, path: `${cwd}/${scope}/mcp.json`, exists: true, problems: [] }));
let categories = { exists: false, preferences: EMPTY_MCP_CATEGORIES };
let extensionsOnly = true;
const extension = { kind: 'extension', name: 'ask-user-web', scope: 'global', path: `${cwd}/ask-user-web.ts`, relativePath: 'ask-user-web.ts', enabled: true };
const writes = [], unexpectedWrites = [], pageErrors = [];
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
try {
  const context = await browser.newContext({ ...localBrowserAuth(base), serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });
  await authenticateLocalContext(context, base);
  await context.addInitScript(() => localStorage.setItem('pi-locale', 'en'));
  await context.route('**/api/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method();
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    const plugins = () => ({ packages: extensionsOnly ? [] : packages, standaloneExtensions: [extension], totals, diagnostics: [], projectResourcesLoaded: true });
    if (path === '/api/plugin-groups/categories') assert.equal(new URL(request.url()).searchParams.get('cwd'), cwd);
    if (path === '/api/plugin-groups/categories' && method === 'GET') return json(categories);
    if (path === '/api/plugin-groups/categories' && method === 'POST') {
      const command = parseMcpCategoriesRequest(request.postDataJSON());
      assert.ok(command?.operation);
      categories = { exists: true, preferences: updateMcpCategories(categories.preferences, command.operation) };
      return json(categories);
    }
    if (path === '/api/plugins' && method === 'POST') {
      const body = request.postDataJSON();
      writes.push(body);
      const { action, scope, source } = body;
      if (body.cwd !== cwd || scope !== 'global' || source !== 'npm:qa-global' || !['enable', 'disable'].includes(action) || 'packages' in body) return json({ error: 'Not a single global toggle' }, 409);
      Object.assign(packages[0], { disabled: action === 'disable', status: action === 'disable' ? 'disabled' : 'installed' });
      return json(plugins());
    }
    if (path === '/api/sessions/ui-state') return json({ state });
    if (path === `/api/agent/${sessionId}/lease`) return json({ running: false });
    if (method !== 'GET') {
      unexpectedWrites.push(`${method} ${path}`);
      return json({ error: 'Blocked by test' }, 409);
    }
    if (path === '/api/plugins/display') return json({ version: 1, entries: {} });
    if (path === '/api/plugins') return json(plugins());
    if (path === '/api/sessions') return json({ sessions: [info], runningSessionIds: [], awaitingInputSessionIds: [] });
    if (path === `/api/sessions/${sessionId}`) return json({ sessionId, filePath: info.path, info, tree: [], context: { messages: [], entryIds: [], hasMore: false } });
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: ': fixture\n\n' });
    if (path === '/api/project-trust') return json(trust);
    if (path === '/api/subagents/profiles') return json({ profiles: [] });
    if (path === '/api/miro/project-overrides') return json({ agents: {} });
    if (path === '/api/agent/running') return json({ runningSessionIds: [], awaitingInputSessionIds: [], serverTime: Date.now() });
    if (path === '/api/models') return json({ models: [], modelList: [], defaultModel: null });
    if (path === '/api/mcp/categories') return json({ exists: true, preferences: EMPTY_MCP_CATEGORIES });
    if (path === '/api/mcp') return json({ mcp: { available: true }, codemode: { sandbox: { state: 'available' }, preference: 'automatic' }, files: mcpFiles, servers: mcpFiles.map(({ scope, path }) => ({ scope, name: `qa-${scope}`, sourcePath: path, configKey: scope, enabled: true, validated: true, envNames: [], headerNames: [], commandFields: [], variableReferences: [], transport: 'http', exposure: 'codemode', url: 'https://example.invalid/' })), project: { cwd, trust } });
    if (path === '/api/skills') return json({ skills: [{ name: 'qa-skill', filePath: `${cwd}/SKILL.md`, baseDir: cwd, disableModelInvocation: false, sourceInfo: { scope: 'project' } }], diagnostics: [], projectResourcesLoaded: true });
    return json({});
  });
  const page = await context.newPage();
  page.on('pageerror', error => { pageErrors.push(error.message); console.error(error.stack); });
  await page.goto(`${base}/?session=${sessionId}`, { waitUntil: 'domcontentloaded' });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await button('Skills').first().click({ timeout: 30_000 });
  await expect(settings.locator('.config-sidebar-group-switch').filter({ visible: true }).first()).toBeVisible();
  await button('MCP').click();
  await expect(settings.locator('.config-sidebar-group-switch').filter({ visible: true }).first()).toBeVisible();
  console.log('PASS Skills and MCP retain group switches');
  await button('Plugins').click();
  const sidebar = settings.locator('.config-sidebar').filter({ visible: true });
  const switchTo = async (area, title) => {
    const tab = area.getByRole('tab', { name: title, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  };
  const move = async (name, group) => {
    await button(`Move ${name} to category`).click();
    await page.getByRole('menuitemradio', { name: group, exact: true }).click();
  };
  const category = (area, name) => area.locator('.mcp-category-section').filter({ has: page.locator('.mcp-category-title').filter({ hasText: name }) }).first();
  const row = (area, name) => area.locator('.config-sidebar-item').filter({ hasText: name });
  await expect(sidebar.getByRole('tab', { name: 'By group' })).toHaveAttribute('aria-selected', 'true');
  await switchTo(sidebar, 'By source');
  await expect(row(sidebar, 'ask-user-web')).toBeVisible();
  await expect(row(sidebar, 'npm:qa-')).toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'extensions-only-source.png') });
  const sourceTab = sidebar.getByRole('tab', { name: 'By source' });
  await sourceTab.focus();
  await sourceTab.press('ArrowRight');
  const groupTab = sidebar.getByRole('tab', { name: 'By group' });
  await expect(groupTab).toBeFocused();
  await expect(groupTab).toHaveAttribute('aria-selected', 'true');
  await sidebar.locator('.plugin-management-section').first().getByRole('button', { name: 'New category in this workspace', exact: true }).click();
  await page.getByRole('textbox', { name: 'Category name' }).fill('Daily tools');
  await button('Save').click();
  await move('ask-user-web', 'Daily tools');
  await expect(row(category(sidebar, 'Daily tools'), 'ask-user-web')).toBeVisible();
  await page.screenshot({ path: join(artifacts, 'extensions-only-grouped.png') });
  console.log('PASS extension-only source and grouped views, create and move');

  extensionsOnly = false;
  await button('Refresh').click();
  for (const scope of ['global', 'project']) await move(`npm:qa-${scope}`, 'Daily tools');
  let group = category(sidebar, 'Daily tools');
  await expect(group.locator('.config-sidebar-item')).toHaveCount(3);
  for (const [name, scope] of [['ask-user-web', 'global'], ['npm:qa-global', 'global'], ['npm:qa-project', 'project']]) {
    await expect(group.locator('.plugin-category-row').filter({ has: page.locator('.config-sidebar-item').filter({ hasText: name }) }).locator('.plugin-purpose-fields')).toContainText(`In use · ${scope}`);
  }
  await expect(sidebar.locator('.config-sidebar-group-switch, [role="switch"], [role="checkbox"]')).toHaveCount(0);
  await group.getByRole('button', { name: 'Category actions: Daily tools', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await page.getByRole('textbox', { name: 'Category name' }).fill('Renamed tools');
  await button('Save').click();
  group = category(sidebar, 'Renamed tools');
  await group.locator('.mcp-category-title').click();
  await expect(group.locator('.mcp-category-title')).toHaveAttribute('aria-expanded', 'false');
  await switchTo(sidebar, 'By source');
  await expect(row(sidebar, 'ask-user-web')).toBeVisible();
  await switchTo(sidebar, 'By group');
  await expect(group.locator('.mcp-category-title')).toHaveAttribute('aria-expanded', 'false');
  await group.locator('.mcp-category-title').click();
  await row(group, 'npm:qa-global').click();
  const detail = settings.locator('.config-detail').filter({ visible: true });
  await detail.getByRole('switch', { name: 'Disable package' }).click();
  await detail.getByRole('switch', { name: 'Enable package' }).click();
  await expect(detail.getByRole('switch', { name: 'Disable package' })).toBeVisible();
  await row(group, 'npm:qa-project').click();
  await expect(detail.getByRole('switch')).toHaveCount(0);
  await row(group, 'ask-user-web').click();
  await expect(detail.getByRole('switch')).toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'mixed-groups.png') });
  console.log('PASS same group mixes both scopes and source types; rename, persisted fold and individual global toggle');

  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  const projectRow = page.locator('[data-row-key^="group:"]').filter({ hasText: 'pi-plugin-categories-fixture' });
  await projectRow.hover();
  await projectRow.locator('button[aria-haspopup="menu"]').click();
  await page.getByText('管理项目能力', { exact: true }).click();
  const projectDialog = page.getByRole('dialog', { name: '项目能力' });
  await projectDialog.getByRole('tab', { name: /^插件/ }).click();
  await switchTo(projectDialog, 'By source');
  await expect(projectDialog.locator('[data-group-id="插件:extensions"]')).toBeVisible();
  await switchTo(projectDialog, 'By group');
  const projectGroup = category(projectDialog, 'Renamed tools');
  await expect(projectGroup.locator('.config-sidebar-item')).toHaveCount(3);
  await expect(projectDialog.locator('.config-sidebar-group-switch, [role="switch"], [role="checkbox"]')).toHaveCount(0);
  await page.screenshot({ path: join(artifacts, 'project-mixed-groups.png') });
  await projectGroup.getByRole('button', { name: 'Category actions: Renamed tools', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete category', exact: true }).click();
  await button('Delete category').click();
  await expect(projectGroup).toHaveCount(0);
  await expect(category(projectDialog, 'Ungrouped').locator('.config-sidebar-item')).toHaveCount(3);
  console.log('PASS project capabilities shares persisted grouping and can delete groups in its native dialog');
  assert.deepEqual(writes, ['disable', 'enable'].map(action => ({ action, cwd, scope: 'global', source: 'npm:qa-global' })));
  assert.deepEqual(unexpectedWrites, []);
  assert.deepEqual(pageErrors, []);
  console.log(`PASS delete preserves members; only two mocked single-global writes; no page errors. Evidence: ${artifacts}`);
} finally {
  await browser.close();
}
