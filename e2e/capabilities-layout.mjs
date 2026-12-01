// Real Chrome, actual dialog TSX/CSS, in-memory data; no server, credentials or config.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const dir = 'components/miro/ProjectCapabilitiesDialog';
const [tsx = `${dir}.tsx`, css = `${dir}.module.css`, variant = 'after'] = process.argv.slice(2);
const output = 'docs/qa/project-capabilities/layout';
mkdirSync(output, { recursive: true });
const modules = new Map();
function bundle(file) {
  if (modules.has(file)) return file;
  const source = readFileSync(file, 'utf8');
  modules.set(file, source.replace(/require\(['"]([^'"]+)['"]\)/g,
    (_, dep) => `load(${JSON.stringify(bundle(createRequire(file).resolve(dep)))})`));
  return file;
}
const react = bundle(require.resolve('react'));
const dom = bundle(require.resolve('react-dom/client'));
const { outputText } = ts.transpileModule(readFileSync(tsx, 'utf8'), { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React,
} });
const app = `const process={env:{NODE_ENV:'production'}};
const modules={${[...modules].map(([name, source]) => `${JSON.stringify(name)}:(module,exports,load)=>{${source}\n}`).join(',')}};
const cache={}; function load(name){if(cache[name])return cache[name].exports; const mod=cache[name]={exports:{}};modules[name](mod,mod.exports,load);return mod.exports;}
const React=load(${JSON.stringify(react)}), {createRoot}=load(${JSON.stringify(dom)});
const kinds=['Skill','子代理','MCP','插件','提示词'];
const long='ExtraLongUnbrokenSegment'.repeat(8);
const cwd='/fixture/department/projects/'+long+'/demo';
const nameFor=i=>i===1?'Layout detail fixture':i===2?long:'Fixture '+i;
const loadCapabilities=async()=>kinds.slice(0,4).flatMap(kind=>Array.from({length:120},(_,i)=>({kind,id:kind+i,name:nameFor(i),source:cwd+'/configs/'+long, status:'可用 · 示例项目状态', choice:'inherit',canToggle:true,canReset:true,
  ...(kind==='Skill'?{skill:{}}:kind==='插件'?{plugin:{description:long,version:'1.0.0',scope:'project',resources:[{kind:'skill',name:'Example',relativePath:long}]}}:kind==='MCP'?{mcp:{transport:'http',target:'https://example.test/'+long,variables:[],envNames:[],headerNames:[]}}:{profile:{scope:'global',name:'demo',description:'Fixture role',systemPrompt:long,tools:[]}})
})));
const exports={}; const mocks={react:React,'./ProjectCapabilitiesDialog.module.css':{default:new Proxy({}, {get:(_,key)=>key})},'./ProjectPromptPanel':{default:()=>React.createElement('p',null,'Prompt fixture')},'../MarkdownBody':{},'../../lib/frontmatter':{},'../../lib/clipboard':{copyText:async()=>{}},'../../lib/miro-project-capabilities':{capabilityKinds:kinds,loadCapabilities,toggleCapability:async()=>{}}};
function require(name){return mocks[name];}
${outputText}
const root=createRoot(document.getElementById('app'));
root.render(React.createElement(exports.default,{cwd,name:'Demo project',projects:[{root:'/other/demo',name:'Demo project'}],settingsCwd:cwd,onSettings:()=>{},onClose:()=>root.unmount()}));`;

const browser = await chromium.launch({ channel: 'chrome' });
const report = [];
try {
  for (const [width, height] of [[320,640], [390,844], [1440,900]]) {
    const mobile = width < 641;
    const page = await browser.newPage({ viewport:{width,height}, hasTouch:mobile, isMobile:mobile });
    await page.setContent(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>
      :root{--bg:#fff;--bg-panel:#f5f5f5;--bg-hover:#edf1f7;--border:#d6dbe2;--text:#18212c;--text-muted:#515c6b;--accent:#245bce;--error:#98242a;font:14px system-ui}
      *,::before,::after{box-sizing:border-box} body{margin:0;background:#dce3ea} h2,h3,p,ul{margin:0} ul{padding:0;list-style:none} button,input,select,textarea{font:inherit;color:inherit} button{background:transparent;border:0} dialog{font:inherit}
      ${readFileSync(css, 'utf8')}
    </style><div id="app"></div>`);
    await page.addScriptTag({ content: app });
    const dialog = page.getByRole('dialog', { name:'项目能力' });
    const activate = locator => mobile ? locator.tap() : locator.click();
    const tabs = dialog.getByRole('group', { name:'能力分类' });
    await activate(tabs.getByRole('button', { name:/^插件 / }));
    const list = dialog.getByRole('region', { name:'插件 列表' });
    const detail = list.getByRole('button', { name:'Layout detail fixture', exact:true });
    await activate(detail);
    await list.getByText('1.0.0', { exact:false }).waitFor();
    const bounds = await dialog.boundingBox();
    const dimensions = await list.evaluate(el => ({ width:el.clientWidth, scrollWidth:el.scrollWidth, height:el.clientHeight, scrollHeight:el.scrollHeight }));
    const tabPositions = await tabs.getByRole('button').evaluateAll(els => els.map(el => ({ y:Math.round(el.getBoundingClientRect().top), height:el.getBoundingClientRect().height })));
    await page.screenshot({ path:`${output}/${variant}-${width}.png` });
    if (variant === 'after') {
      assert.deepEqual([bounds.width,bounds.height], mobile ? [width,height] : [1080,756]);
      assert.ok(dimensions.scrollWidth <= dimensions.width + 1, 'horizontal overflow');
      assert.ok(dimensions.scrollHeight > dimensions.height, 'list should scroll');
      assert.equal(new Set(tabPositions.map(p => p.y)).size, 1);
      if (mobile) {
        assert.ok(tabPositions.every(p => p.height >= 44));
        const box = await list.boundingBox();
        const finger = await page.context().newCDPSession(page);
        const touch = (type, y) => finger.send('Input.dispatchTouchEvent', {type, touchPoints:y == null ? [] : [{x:Math.round(box.x + box.width / 2),y:Math.round(y)}]});
        const start = box.y + box.height * 0.8;
        await touch('touchStart', start);
        for (let i = 1; i <= 6; i++) await touch('touchMove', start - i * 25);
        await touch('touchEnd');
        await page.waitForFunction(() => document.querySelector('[role="region"]').scrollTop > 30);
        await finger.detach();
        await list.evaluate(el=>{el.scrollTop=el.scrollHeight;});
      } else {
        await list.focus();
        await page.keyboard.press('End');
        await page.waitForFunction(() => {const el=document.querySelector('[role="region"]'); return el.scrollTop+el.clientHeight>=el.scrollHeight-1;});
      }
      await list.getByRole('button',{name:'Fixture 119',exact:true}).waitFor();
      assert.ok(await list.evaluate(el=>el.scrollTop + el.clientHeight >= el.scrollHeight - 1));
      assert.ok(await tabs.getByRole('button',{name:/^MCP /}).isVisible());
      await activate(tabs.getByRole('button',{name:/^MCP /}));
      assert.equal(await dialog.getByRole('region',{name:'MCP 列表'}).evaluate(el=>el.scrollTop),0);
      await dialog.getByRole('searchbox').fill('Layout detail');
      assert.equal(await dialog.getByRole('region',{name:'MCP 列表'}).getByRole('listitem').count(),1);
      await activate(dialog.getByRole('button',{name:'关闭',exact:true}));
      await dialog.waitFor({state:'hidden'});
    }
    report.push({ viewport:[width,height], bounds, ...dimensions, tabPositions });
    await page.close();
  }
} finally { await browser.close(); }
writeFileSync(`${output}/${variant}.json`, JSON.stringify(report,null,2)+'\n');
