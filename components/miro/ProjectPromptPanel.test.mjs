import test from 'node:test';
import assert from 'node:assert/strict';
import { createJiti } from 'jiti';
import { registerHooks, createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('.module.css')) return nextLoad(url, context);
    return { format: 'module', shortCircuit: true, source: 'export default new Proxy({}, { get: (_, key) => String(key) });' };
  },
});

const jiti = createJiti(import.meta.url, { jsx: { runtime: 'automatic' }, tsconfigPaths: true });
const { createElement } = await jiti.import('react');
const { renderToStaticMarkup } = await jiti.import('react-dom/server');
const { ProjectPromptContent } = await jiti.import('./ProjectPromptPanel.tsx');
const { I18nProvider } = await jiti.import('@/hooks/useI18n');

const preview = { trusted: true, skipped: [], defaultOpening: false, files: [{ name: 'AGENTS.md', text: 'source body' }], parts: [{ text: '<project_context>' }, { id: 'context', label: '项目指令', source: 'AGENTS.md', text: 'source body' }, { text: '</project_context>' }], sessions: [], live: null };
function render(data, props = {}) {
  return renderToStaticMarkup(createElement(I18nProvider, null, createElement(ProjectPromptContent, { data, selectSession() {}, ...props })));
}

test('renders live text as plain text, offers explicit session selection, and collapses provenance', () => {
  const html = render({ ...preview, sessions: [{ id: 'a' }, { id: 'b' }], live: { id: 'b', text: '<script>fixture</script>' } });
  assert.match(html, /<select/);
  assert.match(html, /value="b" selected=""/);
  assert.match(html, /&lt;script&gt;fixture&lt;\/script&gt;/);
  assert.doesNotMatch(html, /source body|<details open|aria-label="填充前后对照"/);
  assert.match(html, /填充来源未追踪/);
  assert.ok(html.indexOf('fixture') < html.indexOf('<details>'));
});

test('pairs the placeholder and its source in one row without splitting multiline values', () => {
  const value = 'line one\n\nline three';
  const parts = [{ text: 'static preamble' }, { text: '\n\n' }, ...preview.parts.map(p => 'id' in p ? { ...p, text: value } : p)];
  const html = render({ ...preview, parts });
  const rows = html.split('<div class="project-prompt-pair">').slice(1);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /static preamble/);
  assert.match(rows[1], /aria-label="填充前：项目指令"[^>]*>〔项目指令〕/);
  assert.match(rows[1], /aria-label="填充后：项目指令"[^>]*>line one\n\nline three/);
});

test('distinguishes empty live prompt from unavailable project sources', () => {
  const empty = render({ ...preview, live: { id: 'a', text: '' } });
  assert.match(empty, /系统提示词为空/);
  assert.doesNotMatch(empty, /source body/);
  assert.match(render({ ...preview, files: [], parts: [] }), /没有可安全展示的项目正文/);
});

test('lists only hit files with project paths, copy actions and local editor buttons', () => {
  const files = ['AGENTS.md', '.pi/SYSTEM.md', '.pi/APPEND_SYSTEM.md'].map(name => ({ name, text: '' }));
  const html = render({ ...preview, files }, { cwd: '/work/项目/' });
  assert.match(html, /项目指令源文件 · 3/);
  for (const { name } of files) assert.ok(html.includes(`/work/项目/${name}`));
  assert.equal((html.match(/复制路径：/g) || []).length, 3);
  assert.equal((html.match(/editor-open-button/g) || []).length, 3);
  assert.doesNotMatch(html, /<style>|~\/.pi\/agent/);
});

test('zero sources stays zero even with a live snapshot, and exposes no invented file', () => {
  const html = render({ ...preview, files: [], live: { id: 'a', text: 'live snapshot' } }, { cwd: '/work/项目' });
  assert.match(html, /项目指令源文件 · 0/);
  assert.match(html, /当前项目未命中指令源文件/);
  assert.match(html, /live snapshot/);
  assert.doesNotMatch(html, /复制路径：/);
});

test('onFilesLoaded reports real file count and live presence independently', async () => {
  const require = createRequire(import.meta.url);
  const React = await jiti.import('react');
  const deps = {
    react: { ...React, useState: initial => [initial, () => {}], useEffect: effect => effect() },
    '../SystemPromptPanel': await jiti.import('../SystemPromptPanel.tsx'),
    '../SettingsUi': await jiti.import('../SettingsUi.tsx'),
    './ProjectAddCapabilityPanel': await jiti.import('./ProjectAddCapabilityPanel.tsx'),
    './ProjectAddCapabilityPanel.module.css': { default: {} },
  };
  const compiled = ts.transpileModule(readFileSync(new URL('./ProjectPromptPanel.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  new Function('require', 'exports', compiled)(id => deps[id] ?? require(id), exports);
  const calls = [];
  for (const [files, live] of [[preview.files, null], [[], { id: 'live', text: '' }], [[...preview.files, { name: '.pi/SYSTEM.md', text: 'x' }], { id: 'live', text: 'x' }]]) {
    exports.ProjectPromptContent({ data: { ...preview, files, live }, selectSession() {}, onFilesLoaded: info => calls.push(info) });
  }
  assert.deepEqual(calls, [{ fileCount: 1, hasLive: false }, { fileCount: 0, hasLive: true }, { fileCount: 2, hasLive: true }]);
});
