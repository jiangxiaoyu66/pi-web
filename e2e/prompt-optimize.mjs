// Reuse authorized temporary dev server; no model calls, no session writes.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createJiti } from 'jiti';
const base = process.env.E2E_BASE_URL || 'http://127.0.0.1:30143';
assert.equal(new URL(base).origin, 'http://127.0.0.1:30143');
const out = '/tmp/pi-web-prompt-optimize-qa';
mkdirSync(out, { recursive: true });
const jiti = createJiti(import.meta.url);
const { emptySessionUiState, applySessionUiStateRequest } = await jiti.import('../lib/session-ui-state-shared.ts');
const { parsePromptOptimizeInput } = await jiti.import('../lib/prompt-optimize.ts');
// Refuse real writes unless this exact service proves it uses the isolated settings file.
const marker = `Isolated prompt QA ${randomUUID()}`;
writeFileSync(`${out}/agent/settings.json`, JSON.stringify({ promptOptimize: { instruction: marker, model: null } }));
const settingsProbe = await fetch(`${base}/api/prompt-optimize/settings`);
assert.equal((await settingsProbe.json()).instruction, marker, 'Service is not using the isolated QA agentDir');
const cwd = '/fixture/prompt-optimize', id = 'prompt-optimize-fixture';
const results = [], errors = [], blocked = [], calls = [];
let state = emptySessionUiState(), mode = 'ok', pending;
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
await context.addInitScript(cwd => { localStorage.setItem('pi-locale', 'zh-CN'); localStorage.setItem('pi-web:last-custom-cwd', cwd); }, cwd);
const page = await context.newPage();
page.setDefaultTimeout(10000);
page.on('pageerror', e => errors.push(e.message));
const info = { id, cwd, name: 'Prompt QA', path: '/fixture/session.jsonl', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z', messageCount: 0, firstMessage: 'Prompt QA' };
const option = { provider: 'qa', modelId: 'mock-model', name: 'QA Mock Model' };
await context.route('**/api/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname, method = req.method();
  const json = data => route.fulfill({ json: data });
  if (path === '/api/prompt-optimize/settings' && ['GET', 'PUT'].includes(method)) return route.continue();
  if (path === '/api/prompt-optimize' && method === 'POST') {
    const body = req.postDataJSON();
    parsePromptOptimizeInput(body);
    calls.push(body);
    if (mode === 'hold') { await new Promise(resolve => { pending = resolve; }); }
    if (mode === 'fail') return route.fulfill({ status: 503, json: { error: 'QA simulated failure' } });
    return json({ text: '优化后的隔离草稿' });
  }
  if (path === '/api/sessions/ui-state') {
    if (method === 'POST') state = applySessionUiStateRequest(state, req.postDataJSON(), Date.now()).state;
    return json({ state });
  }
  if (path === `/api/agent/${id}/lease`) return json({ running: false, awaitingInput: false, subagentsActive: false });
  if (path === '/api/cwd/validate') return json({ valid: true, path: cwd, projectRoot: cwd, projectKey: cwd });
  if (!['GET', 'HEAD'].includes(method)) { blocked.push(`${method} ${path}`); return route.fulfill({ status: 403, json: { error: 'Unauthorized fixture write' } }); }
  if (path === '/api/models') return json({ models: ['qa/mock-model'], modelList: [option], defaultModel: { provider: 'qa', modelId: 'mock-model' } });
  if (path === '/api/sessions') return json({ sessions: [info], sessionListVersion: 0, runningSessionIds: [], awaitingInputSessionIds: [] });
  if (path === `/api/sessions/${id}`) return json({ sessionId: id, filePath: info.path, info, leafId: null, tree: [], context: { messages: [], entryIds: [], hasMore: false, leafId: null }, totalActiveMs: 0 });
  if (path === '/api/agent/running') return json({ runningSessionIds: [], awaitingInputSessionIds: [], sessionListVersion: 0, sessionUiStateRevision: state.revision, serverNow: Date.now() });
  if (path === '/api/project-trust') return json({ requiresTrust: false, trusted: true, decision: true, servers: [] });
  if (path === '/api/worktrees') return json({ projectRoot: cwd, projectKey: cwd, isGit: false, isTopLevel: true, currentWorktreePath: cwd, worktrees: [] });
  if (path === '/api/tools/settings') return json({ builtinTools: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'] });
  if (path === '/api/cache-miss-notices') return json({ showCacheMissNotices: false });
  if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: ': idle\n\n' });
  return json({ entries: [], files: [], sessions: [], runningSessionIds: [], success: true });
});
const pass = name => { results.push({ name, status: 'PASS' }); console.log('PASS', name); };
try {
  await page.goto(`${base}/?session=${id}`, { waitUntil: 'domcontentloaded' });
  const input = page.locator('.chat-input-textarea');
  await input.waitFor({ timeout: 30000 });
  const wand = page.getByRole('button', { name: '优化提示词', exact: true });
  assert.equal(await wand.isDisabled(), true);
  assert.ok(await wand.locator('svg path').count() > 0);
  pass('空草稿魔法棒禁用且显示 SVG 图标');
  await input.fill('原始隔离草稿'); await wand.click();
  await page.waitForFunction(() => document.querySelector('.chat-input-textarea')?.value === '优化后的隔离草稿');
  assert.equal(calls.length, 1); assert.equal(calls[0].text, '原始隔离草稿');
  assert.deepEqual(blocked, []); pass('优化仅替换草稿，不发送会话');
  await page.getByRole('button', { name: '撤回本次优化', exact: true }).click();
  assert.equal(await input.inputValue(), '原始隔离草稿'); pass('撤回恢复原文');
  mode = 'fail'; await wand.click();
  await page.getByRole('alert').filter({ hasText: 'QA simulated failure' }).waitFor();
  assert.equal(await input.inputValue(), '原始隔离草稿'); pass('失败保留草稿');
  mode = 'hold'; await wand.click();
  await page.getByRole('button', { name: /正在优化/, exact: true }).waitFor();
  await input.fill('请求期间用户新编辑');
  mode = 'ok'; pending();
  await page.waitForTimeout(300);
  assert.equal(await input.inputValue(), '请求期间用户新编辑'); pass('请求期间编辑不被晚到响应覆盖');
  await page.screenshot({ path: `${out}/composer-desktop.png`, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  const sidebarBackdrop = page.locator('.sidebar-overlay-backdrop');
  if (await sidebarBackdrop.evaluate(el => getComputedStyle(el).pointerEvents !== 'none' && Number(getComputedStyle(el).opacity) > 0)) {
    await sidebarBackdrop.click({ position: { x: 370, y: 300 } });
  }
  await input.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const r = document.querySelector('.chat-input-textarea')?.getBoundingClientRect();
    return r && r.y >= 0 && r.bottom <= innerHeight;
  });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: `${out}/composer-390.png`, animations: 'disabled' }); pass('390px composer 无页面横向溢出');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const section = page.locator('.prompt-optimize-settings');
  await section.waitFor();
  const instruction = section.getByLabel('全局优化指令');
  const text = 'QA：保持原意，仅改善结构。';
  await instruction.fill(text);
  await section.getByRole('button', { name: '优化模型', exact: true }).click();
  await page.getByText('QA Mock Model', { exact: true }).last().click();
  await section.getByRole('button', { name: '保存', exact: true }).click();
  await section.getByText('已保存。', { exact: true }).waitFor();
  let disk = JSON.parse(readFileSync(`${out}/agent/settings.json`, 'utf8'));
  assert.equal(disk.promptOptimize.instruction, text);
  assert.deepEqual(disk.promptOptimize.model, { provider: 'qa', modelId: 'mock-model' });
  pass('设置真实保存指令与固定模型到临时 agentDir');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  assert.equal(await instruction.inputValue(), text);
  await section.getByRole('button', { name: '跟随会话模型', exact: true }).click();
  await section.getByRole('button', { name: '保存', exact: true }).click();
  await section.getByText('已保存。', { exact: true }).waitFor();
  disk = JSON.parse(readFileSync(`${out}/agent/settings.json`, 'utf8'));
  assert.equal(disk.promptOptimize.model, null); pass('重新打开保留指令，切换跟随模型保存');
  await page.setViewportSize({ width: 390, height: 844 });
  await instruction.scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const rect = await instruction.boundingBox(); assert.ok(rect.x >= 0 && rect.x + rect.width <= 391);
  await page.screenshot({ path: `${out}/settings-390.png` }); pass('390px 设置指令区域无溢出');
  assert.deepEqual(blocked, []); assert.deepEqual(errors, []);
} catch (error) {
  results.push({ status: 'FAIL', message: error.stack });
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
  writeFileSync(`${out}/failure-dom.txt`, await page.locator('body').innerText());
  console.error(error); process.exitCode = 1;
} finally {
  writeFileSync(`${out}/playwright-results.json`, JSON.stringify({ results, errors, blocked, calls, boundary: 'Only prompt-optimize settings GET/PUT reaches server; model invocation/list and sessions isolated.' }, null, 2));
  await browser.close();
}
