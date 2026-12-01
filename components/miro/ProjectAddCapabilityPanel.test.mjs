import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks, createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createJiti } from 'jiti';
import ts from 'typescript';

registerHooks({ load(url, context, nextLoad) {
  if (!url.endsWith('.module.css')) return nextLoad(url, context);
  return { format: 'module', shortCircuit: true, source: 'export default new Proxy({}, { get: (_, key) => String(key) });' };
} });
const jiti = createJiti(import.meta.url, { jsx: { runtime: 'automatic' }, tsconfigPaths: true });
const React = await jiti.import('react');
const { renderToStaticMarkup } = await jiti.import('react-dom/server');
const api = await jiti.import('./ProjectAddCapabilityPanel.tsx');
const { I18nProvider } = await jiti.import('@/hooks/useI18n');
const { McpAddServer } = await jiti.import('../McpAddServer.tsx');
const cwd = '/work/项目';
const noop = () => {};
function render(component, props) {
  return renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(component, props)));
}
const props = { cwd, trusted: true, onAdded: noop, onCancel: noop };

test('Skill installation targets the explicit project without sidebar context', () => {
  const skill = render(api.ProjectAddCapabilityPanel, { ...props, kind: 'Skill' });
  assert.ok(skill.includes(`${cwd}/.pi/skills`));
  assert.match(skill, /项目专属/);
  assert.doesNotMatch(skill, /~\/.pi\/agent|请先在侧栏/);
  assert.match(skill, /复制路径/);
  assert.match(skill, /SKILL.md/);
  assert.match(skill, /editor-open-button/);
});

test('untrusted projects explain why installation is unavailable but keep local creation available', () => {
  const html = render(api.ProjectAddCapabilityPanel, { ...props, kind: 'Skill', trusted: false });
  assert.match(html, /项目资源需信任后才会加载/);
  assert.match(html, /disabled=""[^>]*>安装到本项目/);
  assert.match(html, /本地新建/);
});

test('MCP loading and disabled diagnostics do not expose plugin mutations', () => {
  assert.match(render(api.ProjectAddCapabilityPanel, { ...props, kind: 'MCP' }), /正在加载项目 MCP 配置/);
  const diagnostic = render(api.ProjectMcpTestAction, { cwd, scope: 'project', name: 'docs', disabled: true });
  assert.match(diagnostic, /disabled=""[^>]*>测试连接/);
  assert.match(diagnostic, /当前不可测试/);
  assert.equal(api.ProjectPluginActions, undefined);
  assert.equal(api.changeProjectPlugin, undefined);
});

test('real HTTP helpers use exact route payloads and force project scope', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([url, JSON.parse(init.body)]);
    return Response.json(url === '/api/mcp' ? { mcp: {}, codemode: {}, files: [], servers: [] } : { results: [], updates: [], success: true });
  });
  await api.installProjectSkill(cwd, ' owner/repo@skill ');
  await api.searchProjectSkills(' frontend ');
  await api.addProjectMcp(cwd, { action: 'add', text: 'https://example.com', scope: 'global' });
  assert.deepEqual(requests[0], ['/api/skills/install', { cwd, scope: 'project', package: 'owner/repo@skill' }]);
  assert.deepEqual(requests[1], ['/api/skills/search', { query: 'frontend' }]);
  for (const [, body] of requests.filter((_, index) => index !== 1)) assert.equal(body.scope, 'project');
  assert.equal(requests[2][1].cwd, cwd);
});

test('HTTP failures and malformed bodies reject instead of claiming installation success', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Project not trusted' }, { status: 403 }));
  await assert.rejects(api.installProjectSkill(cwd, 'owner/repo'), /Project not trusted/);
  const result = await api.addProjectMcp(cwd, { action: 'add', scope: 'project', text: 'x' });
  assert.equal(result.ok, false);
  globalThis.fetch = async () => new Response('not JSON', { status: 500 });
  await assert.rejects(api.installProjectSkill(cwd, 'owner/repo'));
});

// A minimal hook host drives the real event handlers. Only React's render
// boundary is replaced; HTTP and the production MCP helpers remain real.
function mount(component, initialProps) {
  const require = createRequire(import.meta.url);
  const exports = {};
  const states = [];
  let cursor = 0;
  const hooks = { ...React,
    useState(initial) { const i = cursor++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(initial) { const i = cursor++; if (!(i in states)) states[i] = { current: initial }; return states[i]; },
  };
  const dependencies = {
    react: hooks,
    '@/lib/clipboard': awaitableClipboard,
    '../OpenInEditor': awaitableEditor,
    '../SettingsUi': settingsUi,
    '../McpAddServer': { McpAddServer },
    '../mcp-add-helpers': mcpAddHelpers,
    '../mcp-config-helpers': mcpConfigHelpers,
    './CapabilityPrimitives': awaitableCapabilityPrimitives,
    './ProjectAddCapabilityPanel.module.css': { default: {} },
  };
  const compiled = ts.transpileModule(readFileSync(new URL('./ProjectAddCapabilityPanel.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new Function('require', 'exports', compiled)(id => dependencies[id] ?? require(id), exports);
  return () => { cursor = 0; const wrapper = exports[component](initialProps); return wrapper.type(wrapper.props); };
}
const awaitableClipboard = await jiti.import('@/lib/clipboard');
const awaitableEditor = await jiti.import('../OpenInEditor.tsx');
const settingsUi = await jiti.import('../SettingsUi.tsx');
const awaitableCapabilityPrimitives = await jiti.import('./CapabilityPrimitives.tsx');
const mcpAddHelpers = await jiti.import('../mcp-add-helpers.ts');
const mcpConfigHelpers = await jiti.import('../mcp-config-helpers.ts');
function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...React.Children.toArray(tree.props?.children).flatMap(nodes)];
}
function button(tree, text) { return nodes(tree).find(node => node.type === settingsUi.ConfigButton && node.props.children === text); }
const settle = () => new Promise(resolve => setImmediate(resolve));

test('MCP draft changes cannot escape project scope; success triggers onAdded', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ mcp: {}, codemode: {}, files: [], servers: [] }));
  let added = 0;
  const view = mount('ProjectAddCapabilityPanel', { ...props, kind: 'MCP', mcpResponse: {}, onAdded: () => { added++; } });
  let form = nodes(view()).find(node => node.type === McpAddServer);
  assert.equal(form.props.cwd, cwd);
  assert.equal(form.props.draft.scope, 'project');
  form.props.onDraftChange({ ...form.props.draft, scope: 'global' });
  form = nodes(view()).find(node => node.type === McpAddServer);
  assert.equal(form.props.draft.scope, 'project');
  form.props.onSubmit({ action: 'add', scope: 'global', text: 'https://example.com' });
  await settle();
  assert.equal(added, 1);
});

test('MCP diagnostics send the selected cwd, display tool count, and report connection errors', async t => {
  let tested = 0;
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return Response.json({ name: 'docs', scope: 'project', configKey: 'k', result: { state: 'connected', tools: [{ name: 'a' }, { name: 'b' }], testedAt: 1 } });
  });
  const view = mount('ProjectMcpTestAction', { cwd, name: 'docs', scope: 'project', onTested: () => { tested++; } });
  button(view(), '测试连接').props.onClick();
  await settle();
  assert.deepEqual(bodies, [{ cwd, scope: 'project', name: 'docs' }]);
  const text = renderToStaticMarkup(view());
  assert.match(text, /连接成功.*工具数：2/);
  assert.equal(tested, 1);
  globalThis.fetch = async () => Response.json({ error: 'Access denied' }, { status: 403 });
  button(view(), '测试连接').props.onClick();
  await settle();
  assert.match(renderToStaticMarkup(view()), /role="alert"[^>]*>Access denied/);
  assert.equal(tested, 1);
});

test('Skill install uses the project source, blocks duplicate submit, and refreshes only on success', async t => {
  let finish;
  let added = 0;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return new Promise(resolve => { finish = resolve; });
  });
  const view = mount('ProjectAddCapabilityPanel', { ...props, kind: 'Skill', onAdded: () => { added++; } });
  nodes(view()).find(node => node.type === 'input').props.onChange({ target: { value: 'owner/repo@one' } });
  const form = nodes(view()).find(node => node.type === 'form');
  form.props.onSubmit({ preventDefault() {} });
  form.props.onSubmit({ preventDefault() {} });
  assert.equal(calls.length, 1);
  assert.equal(added, 0);
  finish(Response.json({ success: true }));
  await settle();
  assert.deepEqual(calls[0], ['/api/skills/install', { cwd, scope: 'project', package: 'owner/repo@one' }]);
  assert.equal(added, 1);
  nodes(view()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  finish(Response.json({ error: 'Install refused' }, { status: 403 }));
  await settle();
  assert.equal(added, 1);
  assert.match(renderToStaticMarkup(React.createElement(I18nProvider, null, view())), /Install refused/);
});

test('MCP add refusals remain in the official form and never notify success', async t => {
  let added = 0;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Trust required', reason: 'project-untrusted' }, { status: 403 }));
  const view = mount('ProjectAddCapabilityPanel', { ...props, kind: 'MCP', mcpResponse: {}, onAdded: () => { added++; } });
  nodes(view()).find(node => node.type === McpAddServer).props.onSubmit({ action: 'add', text: 'https://example.com', scope: 'project' });
  await settle();
  assert.equal(added, 0);
  assert.equal(nodes(view()).find(node => node.type === McpAddServer).props.failure.reason, 'project-untrusted');
});
