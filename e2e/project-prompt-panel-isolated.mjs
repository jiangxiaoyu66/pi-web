// Browser component test: no Next server, no real login, no access to user config.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const out = 'docs/qa/project-capabilities/prompt-isolated';
mkdirSync(out, { recursive: true });
const production = name => readFileSync(join(dirname(require.resolve(name)), 'cjs', `${name.split('/').join('-')}.production.js`), 'utf8');
const compile = filename => ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const modules = {
  react: production('react'),
  'react/jsx-runtime': production('react/jsx-runtime'),
  'react-dom': production('react-dom'),
  'react-dom/client': production('react-dom/client'),
  scheduler: production('scheduler'),
  '../SystemPromptPanel': compile('components/SystemPromptPanel.tsx'),
  panel: compile('components/miro/ProjectPromptPanel.tsx'),
};
const app = `const modules={${Object.entries(modules).map(([name, code]) => `${JSON.stringify(name)}:(require,module,exports)=>{\n${code}\n}`).join(',')}};
const cache={};function require(name){if(cache[name])return cache[name].exports;const m=cache[name]={exports:{}};modules[name](require,m,m.exports);return m.exports;}
const {createElement:h,useState}=require('react'),{createRoot}=require('react-dom/client'),Panel=require('panel').default;
function App(){const [cwd,set]=useState('/qa/a/demo'),[open,show]=useState(false);return h('main',null,h('h1',null,'项目系统提示词 · 合成测试'),h('label',null,'查看项目 ',h('select',{value:cwd,onChange:e=>set(e.target.value)},h('option',{value:'/qa/a/demo'},'demo · A'),h('option',{value:'/qa/b/demo'},'demo · B'),h('option',{value:'/qa/empty/demo'},'demo · 空态'))),!open?h('button',{onClick:()=>show(true)},'打开提示词'):h(Panel,{cwd}));}createRoot(document.getElementById('root')).render(h(App));`;
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>合成测试</title><style>
:root{--bg-panel:#f7f9fc;--border:#d5dfea;--text-muted:#223650;--font-mono:ui-monospace,monospace;color:#182535;background:#eaf0f6;font:16px system-ui}body{margin:0}main{box-sizing:border-box;width:min(940px,100%);margin:auto;padding:18px}h1{font-size:22px}button,select{margin:6px 4px;padding:6px;min-height:32px}button[aria-pressed=true]{background:#d6e9ff;border:2px solid #285999}section{margin-top:12px}details{margin-top:10px}</style><div id="root"></div><script src="/app.js"></script></html>`;
const seed = { live: null, files: [], assembled: '', defaultOpening: false, sessions: [], skipped: [], trusted: true };
const alpha = 'QA-ALPHA synthetic project body.', bravo = 'QA-BRAVO synthetic project body.';
const state = [], requests = [], errors = [];
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
    const context = await browser.newContext({ viewport, hasTouch: label === 'mobile', isMobile: label === 'mobile', serviceWorkers: 'block' });
    await context.route('**/*', r => {
      const req = r.request(), url = new URL(req.url());
      if (url.origin !== 'http://prompt-qa.invalid' || req.method() !== 'GET') return r.abort();
      if (url.pathname === '/') return r.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
      if (url.pathname === '/app.js') return r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: app });
      if (url.pathname !== '/api/miro/project-prompt') return r.abort();
      const cwd = url.searchParams.get('cwd');
      requests.push({ label, cwd });
      const text = { '/qa/a/demo': alpha, '/qa/b/demo': bravo }[cwd];
      return r.fulfill({ json: text ? { ...seed, assembled: text, files: [{ name: 'AGENTS.md', text: `SOURCE ${text}` }] } : seed });
    });
    const p = await context.newPage();
    p.setDefaultTimeout(7000);
    p.on('pageerror', e => errors.push(e.message));
    try {
      await p.goto('http://prompt-qa.invalid/');
      assert.equal(requests.filter(x => x.label === label).length, 0);
      await p.getByRole('button', { name: '打开提示词' }).click();
      const panel = p.getByRole('region', { name: '项目系统提示词', exact: true });
      const after = panel.getByRole('button', { name: /^填充后/ }), before = panel.getByRole('button', { name: /^填充前/ });
      async function inViewport(text) {
        const el = panel.getByText(text, { exact: true });
        await el.waitFor();
        const rect = await el.boundingBox();
        assert.ok(rect && rect.width > 0 && rect.height > 0 && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= viewport.width + 1 && rect.y + rect.height <= viewport.height + 1, 'fixture body must be in viewport without scrolling');
        assert.ok(await el.evaluate(e => { const r=e.getBoundingClientRect(), style=getComputedStyle(e);return style.visibility==='visible' && Number(style.opacity)>0 && e.contains(document.elementFromPoint(r.left+2,r.top+r.height/2)); }), 'fixture body must not be occluded');
      }
      await inViewport(alpha);
      assert.equal(await after.getAttribute('aria-pressed'), 'true');
      assert.equal(await panel.getByText(`SOURCE ${alpha}`, { exact: true }).count(), 0);
      const screenshot = `${label}.png`;
      await p.screenshot({ path: `${out}/${screenshot}` });
      state.push({ label, case: '首次打开默认填充后，正文在视口内', status: 'PASS', screenshot });
      await before.click();
      await inViewport(`SOURCE ${alpha}`);
      const picker = p.getByLabel('查看项目');
      await picker.selectOption('/qa/b/demo');
      await inViewport(bravo);
      assert.equal(await after.getAttribute('aria-pressed'), 'true');
      assert.equal(await panel.getByText(alpha, { exact: true }).count(), 0);
      await before.click();
      await inViewport(`SOURCE ${bravo}`);
      assert.equal(await panel.getByText(`SOURCE ${alpha}`, { exact: true }).count(), 0);
      await picker.selectOption('/qa/a/demo');
      await inViewport(alpha);
      assert.equal(await panel.getByText(bravo, { exact: true }).count(), 0);
      state.push({ label, case: '同名项目 A → B → A，无残留且重置为填充后', status: 'PASS' });
      await picker.selectOption('/qa/empty/demo');
      await panel.getByText('没有可安全展示的项目正文。', { exact: true }).waitFor();
      assert.equal(await panel.locator('.system-prompt-text').count(), 0);
      await before.click();
      await panel.getByText('没有可展示的项目源文。', { exact: true }).waitFor();
      assert.equal(await panel.locator('.system-prompt-text').count(), 0);
      assert.deepEqual(requests.filter(x => x.label === label).map(x => x.cwd), ['/qa/a/demo', '/qa/b/demo', '/qa/a/demo', '/qa/empty/demo']);
      state.push({ label, case: '无正文与无源文两个空态', status: 'PASS' });
    } catch (e) { state.push({ label, status: 'FAIL', message: e.message }); process.exitCode = 1; }
    finally { await context.close(); }
  }
} finally {
  await browser.close();
  if (errors.length) process.exitCode = 1;
  writeFileSync(`${out}/results.json`, JSON.stringify({ boundary: 'actual component; synthetic host, selection and GET response; no service contacted', state, errors, requests }, null, 2) + '\n');
  for (const item of state) console.log(item.label, item.status, item.case ?? item.message);
}
