import assert from 'node:assert/strict';
// STALE (2026-11): this scenario drives the retired three-state policy UI (`按用途`, `全局组内策略`,
// `x 项目选择`, `来源原值/项目策略/强制停用`) and the retired project skill switch. Skills now
// follow Pi's own configuration (no web switch; a skills PATCH is refused with 410), so the
// `skills[...]` assertions below describe behaviour that no longer exists. Kept for the role
// field/copy scenarios' fixture value; the read-only skill counterpart lives in
// e2e/capabilities-switches.mjs. Not rewritten here on purpose.
import {mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {spawnSync} from 'node:child_process';
const [box,port]=process.argv.slice(2), A=box+'/a/demo', B=box+'/b/demo', agent=box+'/agent';
assert.ok(/^\d+$/.test(port)&&port!=='30142'&&existsSync(A+'/.pi/skills/sample/SKILL.md'));
const base=`http://127.0.0.1:${port}`, out='docs/qa/project-capabilities/policy', images='public/miro-qa/policy';
for(const dir of [out,images,agent+'/agents',agent+'/skills/qa-first',agent+'/skills/qa-second',box+'/qa-plugin'])mkdirSync(dir,{recursive:true});
const put=(p,s)=>writeFileSync(p,s), j=p=>JSON.parse(readFileSync(p,'utf8'));
const source=agent+'/agents/qa-role.md', role=(model)=>`---\nname: qa-role\ndescription: Synthetic role fixture\nmodel: ${model}\ntools: [read, grep]\n---\nSynthetic prompt fixture.\n`;
put(source,role('qa-model-a'));
for(const name of ['qa-first','qa-second'])put(`${agent}/skills/${name}/SKILL.md`,`---\nname: ${name}\ndescription: Synthetic skill fixture\n---\nSynthetic instructions.\n`);
put(box+'/qa-plugin/package.json',JSON.stringify({name:'qa-plugin',version:'1.0.0'}));
put(agent+'/settings.json',JSON.stringify({packages:[box+'/qa-plugin']}));
put(agent+'/trust.json',JSON.stringify({[A]:true,[B]:true}));
const bOverrides=B+'/.pi/miro-project-overrides.json';put(bOverrides,JSON.stringify({skills:{'qa-first':false},agents:{}}));
const bInitial=readFileSync(bOverrides,'utf8');
const records=[], optionObservations=[];
async function test(name,fn){try{await fn();records.push({name,status:'PASS'});}catch(e){records.push({name,status:'FAIL',detail:String(e.message).replaceAll(box,'<temp>').split('\n').slice(0,4).join(' ')});process.exitCode=1;}finally{const r=records.at(-1);console.log(r.status,r.name,r.detail??'');writeFileSync(out+'/results.json',JSON.stringify(records,null,2)+'\n');}}
const browser=await chromium.launch({channel:'chrome'});
try{
 const c=await browser.newContext({viewport:{width:1440,height:900},locale:'en-US',serviceWorkers:'block'});
 await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 const p=await c.newPage();p.setDefaultTimeout(22000);
 const dialog=p.getByRole('dialog',{name:'项目能力',exact:true});
 const tab=n=>dialog.getByRole('button',{name:new RegExp('^'+n+'(?:\\s|$)')});
 const picker=dialog.getByLabel('查看项目');
 const field=(root,label)=>root.getByLabel(label,{exact:true});
 const item=(name)=>dialog.locator('button[data-row]').filter({hasText:name});
 async function select(cwd){await picker.waitFor();const label=(await picker.locator('option').allTextContents()).find(x=>x.includes(cwd));assert.ok(label,'same-name project option missing');await picker.selectOption({label});}
 async function home(){await p.goto(base+'/?session=fixture-a',{waitUntil:'domcontentloaded',timeout:120000});}
 async function open(cwd=A){await home();const group=p.locator('[data-row-key^="group:"]').first();await group.hover({timeout:45000});await group.locator('button[aria-haspopup="menu"]').click();await p.getByText('管理项目能力',{exact:true}).click();await select(cwd);}
 const region=n=>dialog.getByRole('region',{name:n+' 列表',exact:true});
 async function options(select,caseName){const rows=await select.evaluate(el=>Array.from(el.options,o=>({value:o.value,label:o.text})));const safe=rows.map(row=>({...row,label:row.label.replaceAll(box,'<temp>')}));optionObservations.push({case:caseName,count:rows.length,options:safe});writeFileSync(out+'/options.json',JSON.stringify(optionObservations,null,2)+'\n');console.log('OPTIONS',caseName,rows.length,JSON.stringify(safe));return rows;}
 async function assign(root,group,matcher){const manage=root.locator('summary').filter({hasText:/^管理用途分组$/});await manage.click();const f=manage.locator('..');await field(f,'分组名称').fill(group);await f.getByRole('button',{name:'创建',exact:true}).click();const inputs=f.locator('select');assert.equal(await inputs.count(),3);const selectItem=inputs.nth(1);const entry=(await options(selectItem,group)).find(x=>matcher.test(x.label.trim()));assert.ok(entry,'synthetic item missing from grouping picker; see OPTIONS metadata');await selectItem.selectOption({value:entry.value});const destination=inputs.nth(2);assert.ok((await options(destination,group+' destination')).some(x=>x.value===group));await destination.selectOption({value:group});await manage.click();await (await dialog.isVisible()?dialog.getByRole('tab',{name:'按用途'}):root.getByRole('button',{name:'按用途',exact:true})).click();await root.locator('summary').filter({hasText:group}).waitFor();}
 async function verifyGroup(root,group,pattern){await root.locator('summary').filter({hasText:group}).waitFor();assert.equal(await (await dialog.isVisible()?dialog.getByRole('tab',{name:'按用途'}).getAttribute('aria-selected'):root.getByRole('button',{name:'按用途',exact:true}).getAttribute('aria-pressed')),'true');const bucket=root.locator('details').filter({has:p.locator('summary').filter({hasText:group})}).filter({hasText:pattern});assert.ok(await bucket.count());}
 async function plugins(){await open();await dialog.getByRole('button',{name:'关闭',exact:true}).click();await dialog.waitFor({state:'hidden'});await p.getByRole('button',{name:'Settings',exact:true}).click();const s=p.getByRole('dialog',{name:'Settings',exact:true});await s.getByRole('button',{name:'Plugins',exact:true}).click();await s.getByRole('button',{name:'按用途',exact:true}).waitFor();return s;}
 await test('全局插件用途分组：创建、归类、刷新恢复',async()=>{const s=await plugins();await assign(s,'QA global purpose',/qa-plugin/);await verifyGroup(await plugins(),'QA global purpose',/qa-plugin/);});
 await test('项目用途分组：刷新保留且同名 B 不共享',async()=>{await open();const r=region('Skill');await assign(r,'QA project purpose',/qa-first/);await open();await verifyGroup(r,'QA project purpose',/qa-first/);await select(B);await dialog.getByRole('tab',{name:'按来源'}).waitFor();assert.equal(await dialog.getByRole('tab',{name:'按来源'}).getAttribute('aria-selected'),'true');assert.equal(await r.locator('summary').filter({hasText:'QA project purpose'}).count(),0);});
 await test('批量停用→启用→恢复继承；真实落盘、刷新；B 不变',async()=>{
  await open();await dialog.getByRole('searchbox').fill('qa-');await item('qa-first').waitFor();
  const sourceTab=dialog.getByRole('tab',{name:'按来源'});await sourceTab.click();const details=dialog.getByRole('group',{name:'全局组内策略'});
  const file=A+'/.pi/miro-project-overrides.json';
  for(const [label,expected] of [['停用',false],['启用',true],['恢复继承',undefined]]){
   p.once('dialog',d=>d.accept());await details.getByRole(label==='恢复继承'?'button':'checkbox',{name:label,exact:true}).click();await region('Skill').getByRole('status').filter({hasText:'更新 2 · 失败 0'}).waitFor();
   assert.equal(j(file).skills['qa-first'],expected);assert.equal(j(file).skills['qa-second'],expected);assert.equal(readFileSync(bOverrides,'utf8'),bInitial);
   if(expected===false){await item('qa-first').filter({hasText:'未启用'}).click();const article=dialog.locator('article');for(const text of ['来源原值','项目策略','当前生效','强制停用'])await article.getByText(text,{exact:true}).waitFor();assert.match(await article.locator('dl').innerText(),/项目覆盖 · 已停用/);}
   await open();await dialog.getByRole('searchbox').fill('qa-');await item('qa-first').click();assert.equal(await dialog.getByLabel('qa-first 项目选择').inputValue(),expected===undefined?'inherit':expected?'on':'off');
  }
  await select(B);await item('qa-first').filter({hasText:'未启用'}).waitFor();await item('qa-second').waitFor();assert.equal(await item('qa-second').filter({hasText:'未启用'}).count(),0);
 });
 function resolved(cwd){const run=spawnSync(process.execPath,['--input-type=module','-e',`import {createJiti} from 'jiti';const {resolveSubagentProfile}=await createJiti(import.meta.url).import('./lib/subagents.ts');const p=resolveSubagentProfile(process.argv[1],'qa-role');console.log(JSON.stringify({model:p.model,tools:p.tools}));`,cwd],{encoding:'utf8',timeout:20000,env:{PATH:process.env.PATH,HOME:box+'/home',PI_CODING_AGENT_DIR:agent}});assert.equal(run.status,0,run.stderr);return JSON.parse(run.stdout.trim().split('\n').at(-1));}
 const request=async(cwd,name)=>{const r=await fetch(`${base}/api/miro/project-role-fields?${new URLSearchParams({cwd,name})}`);return {status:r.status,body:await r.json()};};
 async function roleDetail(){await open();await tab('子代理').click();await item('qa-role').first().click();}
 await test('字段覆盖：工具真实 PUT，继承模型保留，B 无覆盖',async()=>{
  await roleDetail();const edit=dialog.getByLabel(/项目字段覆盖（JSON）/);await edit.fill('{"tools":["grep"]}');const reply=p.waitForResponse(r=>r.url().endsWith('/api/miro/project-role-fields')&&r.request().method()==='PUT');await dialog.getByRole('button',{name:'保存字段覆盖'}).click();assert.equal((await reply).status(),200);
  assert.deepEqual(j(A+'/.pi/role-fields/qa-role.json'),{tools:['grep']});assert.ok(!existsSync(B+'/.pi/role-fields/qa-role.json'));assert.equal(readFileSync(source,'utf8'),role('qa-model-a'));
  assert.deepEqual(resolved(A),{model:'qa-model-a',tools:['grep']});
  put(source,role('qa-model-b'));
  await roleDetail();await dialog.getByRole('button',{name:'保存字段覆盖'}).locator('xpath=self::button[not(@disabled)]').waitFor();assert.deepEqual(JSON.parse(await edit.inputValue()),{tools:['grep']});
  assert.deepEqual(resolved(A),{model:'qa-model-b',tools:['grep']});assert.deepEqual(resolved(B),{model:'qa-model-b',tools:['read','grep']});
  assert.deepEqual((await request(B,'qa-role')).body.fields,{});
 });
 await test('完整副本：真实保存、同名遮蔽可见、字段 API 409',async()=>{
  await roleDetail();await dialog.getByRole('button',{name:'在本项目自定义'}).click();const form=dialog.getByLabel('系统提示');await form.fill('Synthetic complete-copy marker.');const reply=p.waitForResponse(r=>r.url().endsWith('/api/subagents/profiles')&&r.request().method()!=='GET');await dialog.getByRole('button',{name:'保存项目角色'}).click();assert.ok((await reply).ok());
  const copy=readFileSync(A+'/.pi/agents/qa-role.md','utf8');assert.match(copy,/Synthetic complete-copy marker/);assert.match(copy,/qa-model-b/);assert.ok(!existsSync(B+'/.pi/agents/qa-role.md'));assert.equal(readFileSync(source,'utf8'),role('qa-model-b'));assert.equal((await request(A,'qa-role')).status,409);assert.deepEqual(j(A+'/.pi/role-fields/qa-role.json'),{tools:['grep']});
  put(source,role('qa-model-c'));assert.equal(readFileSync(A+'/.pi/agents/qa-role.md','utf8'),copy);assert.deepEqual(resolved(A),{model:'qa-model-b',tools:['read','grep']});assert.deepEqual(resolved(B),{model:'qa-model-c',tools:['read','grep']});
  await open();await tab('子代理').click();await item('qa-role').filter({hasText:'被遮蔽'}).click();await dialog.getByText('非生效来源 · 只读',{exact:true}).waitFor();assert.equal(await dialog.getByRole('button',{name:'在本项目自定义'}).count(),0);
 });
 await test('合成桌面/手机截图：被遮蔽详情、返回列表',async()=>{
  await open();await tab('子代理').click();const shadow=item('qa-role').filter({hasText:'被遮蔽'});
  await shadow.click();await dialog.getByText('非生效来源 · 只读',{exact:true}).waitFor();
  const mask=[dialog.getByLabel('查看项目'),dialog.getByText(box,{exact:false}).filter({visible:true}).locator('xpath=self::div | self::span')];
  await dialog.screenshot({path:images+'/desktop.png',mask,maskColor:'#dfe6ef'});
  await p.setViewportSize({width:390,height:844});const rect=await dialog.boundingBox();assert.ok(rect.width<=390&&rect.height<=844);await dialog.screenshot({path:images+'/mobile.png',mask,maskColor:'#dfe6ef'});
  await dialog.getByRole('button',{name:/返回列表/}).click();await shadow.waitFor();
 });
}finally{await browser.close();}
