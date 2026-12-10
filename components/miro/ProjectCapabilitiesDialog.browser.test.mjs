import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const { chromium } = require('playwright');
const dialog = resolve('components/miro/ProjectCapabilitiesDialog.tsx');
const modules = new Map();
const stub = `const dummy=()=>null; module.exports=new Proxy({}, {get: (_,key)=>key==='__esModule'?true:({default:dummy, ConfigButton:'button', postMcpTest:()=>fetch('/api/mcp/test',{method:'POST'}), capabilityKinds:['Skill','MCP'], loadProjectCapabilitiesSnapshot:async()=>({rows:window.rows,trusted:true,mcpResponse:{mcp:{available:true}}}), uniqueSidebarSkills:r=>r.filter(x=>x.kind==='Skill'), useMcpCategories:()=>({preferences:{}}), useI18n:()=>({t:key=>key}), projectSummaryCounts:r=>({total:r.length,active:r.filter(x=>x.enabled).length}), filterCapabilityRows:(r,o)=>o.filter==='active'?r.filter(x=>x.enabled):r, buildCapabilityTree:(kind,rows)=>rows.length ? [{id:'group',label:'测试组',nodeKind:'scope',depth:0,leaves:rows,children:[],allRows:rows,stats:{total:rows.length,active:rows.filter(x=>x.enabled).length},skillDirectories:{total:0,active:0,partial:0}}] : []})[key] || dummy});`;
modules.set('stub', {code:stub,deps:{}});
function include(path) {
  if (modules.has(path)) return path;
  modules.set(path, null);
  if (path.endsWith('.css')) { modules.set(path,{code:"module.exports=new Proxy({}, {get:(_,k)=>k==='__esModule'?false:k});",deps:{}}); return path; }
  let code = readFileSync(path,'utf8');
  if (/\.tsx?$/.test(path)) code=ts.transpileModule(code,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText;
  const deps={};
  for (const [,spec] of code.matchAll(/require\(["']([^"']+)["']\)/g)) {
    if (spec==='./ProjectAddCapabilityPanel') { deps[spec]=include(resolve(dirname(path),spec+'.tsx')); continue; }
    if (path.endsWith('/ProjectAddCapabilityPanel.tsx') && !['react','react/jsx-runtime'].includes(spec) && !spec.endsWith('.css')) { deps[spec]='stub'; continue; }
    if (path===dialog && spec!=='react' && spec!=='react/jsx-runtime' && spec!=='./CapabilityPrimitives' && spec!=='./ProjectSkillLoadingControl' && !spec.endsWith('.css')) { deps[spec]='stub'; continue; }
    const target=(spec==='./CapabilityPrimitives' || spec==='./ProjectSkillLoadingControl') ? resolve(dirname(path), spec + '.tsx') : spec.startsWith('.') ? require.resolve(resolve(dirname(path),spec)) : createRequire(path).resolve(spec);
    deps[spec]=include(target);
  }
  modules.set(path,{code,deps}); return path;
}
const entry=include(dialog), react=include(require.resolve('react')), client=include(require.resolve('react-dom/client'));
const factories=[...modules].map(([id,x])=>`${JSON.stringify(id)}:[function(module,exports,require){\n${x.code}\n},${JSON.stringify(x.deps)}]`).join(',');
const bundle=`(()=>{const process={env:{NODE_ENV:'production'}};const modules={${factories}},cache={};function load(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};const [fn,deps]=modules[id];fn(m,m.exports,s=>load(deps[s]));return m.exports}window.React=load(${JSON.stringify(react)});window.Dialog=load(${JSON.stringify(entry)}).default;window.root=load(${JSON.stringify(client)}).createRoot(document.getElementById('root'))})();`;
let browser,page;
before(async()=>{browser=await chromium.launch({channel:'chrome',headless:true});page=await browser.newPage();await page.setContent('<div id="root"></div>');await page.addScriptTag({content:bundle});});
after(async()=>{await browser?.close();});
async function mount(count, mode) {
  await page.evaluate(()=>root.render(null));
  await page.waitForFunction(()=>!document.getElementById('root').childElementCount);
  await page.evaluate(({count,mode})=>{ window.rows=Array.from({length:count},(_,i)=>({id:String(i),name:`skill${i}`,source:`/skills/${i}/SKILL.md`,kind:'Skill',enabled:false,excluded:{},canToggle:true})); window.calls=[];window.confirm=()=>false;window.fetch=async(url,init)=>{calls.push([String(url),init?.method||'GET']); if(String(url).includes('/api/miro/project-skills')) return mode==='unsupported' ? new Response(JSON.stringify({error:'不支持此来源'}),{status:409}) : init?.method==='PATCH' ? new Response(JSON.stringify({error:'conflict'}),{status:409}) : Response.json({choice:'inherit'}); return Response.json({error:'fixture preview unavailable'}, {status:404});};root.render(React.createElement(Dialog,{cwd:'/fixture',name:'fixture',projects:[],onSettings(){},onClose(){}})); },{count,mode});
  await page.locator('.groupHeading .enableSwitch').waitFor();
  await page.evaluate(()=>{calls.length=0});
}
test('browser: MCP detail keeps a successful record separate from project opt-in; filtering is read-only', async()=>{
  await page.evaluate(()=>root.render(null));
  await page.waitForFunction(()=>!document.getElementById('root').childElementCount);
  await page.evaluate(()=>{
    window.calls=[]; window.fetch=async(url,init)=>{ calls.push([String(url),init?.method || 'GET']); return Response.json({}); };
    window.rows=[{ id:'mcp:project:demo', name:'demo', key:'demo', source:'/fixture/.pi/mcp.json', kind:'MCP', enabled:false,
      rawMcp:{scope:'project',override:{keys:['exposure']}}, mcp:{fileEnabled:true, blockKey:'projectMcp.noOptIn', history:{labelKey:'mcp.state.connected'}, envNames:[],headerNames:[],variables:[],overrideKeys:['exposure']} }];
    root.render(React.createElement(Dialog,{cwd:'/fixture',name:'fixture',projects:[],onSettings(){},onClose(){}}));
  });
  await page.getByRole('tab',{name:/MCP/}).click();
  await page.getByRole('button',{name:'测试连接',exact:true}).waitFor();
  for (const key of ['projectMcp.merged','projectMcp.on','projectMcp.history','mcp.state.connected']) await page.getByText(key,{exact:true}).waitFor();
  await page.getByText(/projectMcp.off.*projectMcp.noOptIn/).waitFor();
  await page.getByRole('button',{name:'已启用 0',exact:true}).click();
  await page.getByText('projectMcp.history',{exact:true}).waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>calls),[]);
});

test('browser: five-item group cancellation makes no requests',async()=>{await mount(5,'cancel');await page.locator('.groupHeading .enableSwitch').click();assert.equal((await page.evaluate(()=>calls)).some(([,method])=>method==='PATCH'),false);});
test('browser: unsupported group displays refusal without PATCH',async()=>{await mount(2,'unsupported');await page.locator('.groupHeading .enableSwitch').click();await page.getByRole('alert').filter({hasText:/skill0：不支持此来源；未修改任何技能/}).waitFor();assert.equal((await page.evaluate(()=>calls)).some(([,m])=>m==='PATCH'),false);});
test('browser: failed PATCH displays error, no success, and reread works',async()=>{await mount(2,'failure');await page.locator('.groupHeading .enableSwitch').click();await page.getByRole('alert').getByText(/conflict/).waitFor();assert.equal(await page.getByText(/项目技能加载配置已保存/).count(),0);await page.getByRole('button',{name:'重新读取'}).click();await page.getByRole('alert').filter({hasText:'conflict'}).waitFor({state:'detached'});assert.equal((await page.evaluate(()=>calls)).filter(([,m])=>m==='PATCH').length,1);});

test('browser: skill switches retain disabled rows and refresh selected detail', async()=>{
  await page.evaluate(()=>root.render(null));
  await page.waitForFunction(()=>!document.getElementById('root').childElementCount);
  await page.evaluate(()=>{
    window.rows=Array.from({length:2},(_,i)=>({id:String(i),name:`skill${i}`,key:`skill${i}`,source:`/skills/${i}/SKILL.md`,kind:'Skill',enabled:true,canToggle:true,skill:{configPath:'fixture'}}));
    window.fetch=async(url,init)=>{
      if (!String(url).includes('/api/miro/project-skills')) return Response.json({error:'fixture'}, {status:404});
      const control=path=>{const row=rows.find(r=>r.source===path);return {choice:row.enabled?'inherit':'unload',loaded:row.enabled,manualOnly:false};};
      if(init?.method==='PATCH') {
        const body=JSON.parse(init.body), items=body.items||[body];
        window.rows=rows.map(r=>{const item=items.find(i=>i.filePath===r.source);return item?{...r,enabled:item.choice!=='unload',excluded:item.choice==='unload'?{source:'fixture',scope:'project'}:undefined}:r;});
        return Response.json(body.items?{}:control(body.filePath));
      }
      return Response.json(control(new URL(String(url),'http://fixture.test').searchParams.get('filePath')));
    };
    root.render(React.createElement(Dialog,{cwd:'/fixture',name:'fixture',projects:[],onSettings(){},onClose(){}}));
  });
  await page.locator('.groupHeading .enableSwitch').waitFor();
  await page.locator('.groupHeading button').first().click();
  const detail=page.getByRole('switch',{name:'在本项目加载技能'});
  await detail.waitFor();
  const rowSwitch=page.getByRole('switch',{name:'skill0 启用'});
  await rowSwitch.click();
  await page.waitForFunction(()=>window.rows[0].enabled===false);
  await page.waitForFunction(()=>document.querySelector('[aria-label="在本项目加载技能"]')?.getAttribute('aria-checked')==='false');
  assert.equal(await detail.getAttribute('aria-checked'),'false');
  assert.equal(await rowSwitch.getAttribute('aria-checked'),'false');
  assert.equal(await page.getByText('skill0',{exact:true}).count()>0,true);
  await rowSwitch.click();
  await page.waitForFunction(()=>window.rows[0].enabled===true);
  await page.locator('.groupHeading .enableSwitch').click();
  await page.waitForFunction(()=>window.rows.every(r=>!r.enabled));
  await page.waitForFunction(()=>document.querySelector('[aria-label="在本项目加载技能"]')?.getAttribute('aria-checked')==='false');
  assert.equal(await page.getByText('skill0',{exact:true}).count()>0,true);
  assert.equal(await page.getByText('skill1',{exact:true}).count()>0,true);
  await page.getByRole('button',{name:'已启用 0',exact:true}).click();
  assert.equal(await page.getByText('skill0',{exact:true}).count(),0);
});
