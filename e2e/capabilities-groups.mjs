// Run with bash e2e/capabilities-acceptance.sh --group-ui (disposable HOME + projects).
import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync, readFileSync} from 'node:fs';
import {chromium} from 'playwright';
const [box, port] = process.argv.slice(2), root = `${box}/a/demo`;
assert.match(readFileSync(`${root}/.pi/skills/sample/SKILL.md`,'utf8'), /description: fixture/);
for (const name of ['sibling','hidden']) {
  const dir = `${box}/agent/skills/${name}`;
  mkdirSync(dir,{recursive:true}); writeFileSync(`${dir}/SKILL.md`,`---\nname: ${name}\ndescription: fixture\n---\nfixture\n`);
}
const browser = await chromium.launch({channel:'chrome'});
try {
  const p = await browser.newPage({viewport:{width:1280,height:900}});
  await p.goto(`http://127.0.0.1:${port}/?session=fixture-a`,{waitUntil:'domcontentloaded',timeout:120000});
  const project=p.locator('[data-row-key^="group:"]').first(); await project.hover(); await project.locator('button[aria-haspopup="menu"]').click(); await p.getByText('管理项目能力',{exact:true}).click();
  const d=p.getByRole('dialog',{name:'项目能力',exact:true}), picker=d.getByLabel('查看项目');
  const option=picker.locator('option').filter({hasText:root}); await option.waitFor({state:'attached'});
  await picker.selectOption({value:await option.getAttribute('value')});
  await p.route('**/api/miro/project-overrides', r=>{assert.equal(r.request().postDataJSON().cwd,root); return r.continue();});
  await p.setViewportSize({width:390,height:844});
  const source=d.getByRole('tab',{name:'按来源'}), purpose=d.getByRole('tab',{name:'按用途'}), search=d.getByRole('searchbox');
  const state=()=>JSON.parse(readFileSync(`${root}/.pi/miro-project-overrides.json`,'utf8')).skills;
  p.on('dialog',dialog=>dialog.accept());
  async function toggle(label) {
    const control=d.getByRole('group',{name:`${label}组内策略`,exact:true}).getByRole('checkbox');
    const bounds=await control.boundingBox(); assert.ok(bounds && bounds.x>=0 && bounds.x+bounds.width<=390);
    await control.click(); await d.getByRole('status').filter({hasText:'更新 1 · 失败 0'}).waitFor(); await control.locator('xpath=self::button[not(@disabled)]').waitFor();
  }
  await d.getByRole('button',{name:'sibling',exact:true}).waitFor();
  assert.ok((await source.boundingBox()).y < (await search.boundingBox()).y);
  await search.fill('sibling'); await toggle('全局'); assert.deepEqual(state(),{sibling:false}); await search.fill('');
  assert.equal(await d.getByRole('group',{name:'全局组内策略'}).getByRole('checkbox').getAttribute('aria-checked'),'mixed');
  await toggle('项目'); assert.deepEqual(state(),{sibling:false,sample:false});
  await source.press('ArrowRight'); assert.equal(await purpose.getAttribute('aria-selected'),'true');
  await d.getByText('管理用途分组',{exact:true}).click(); await d.getByLabel('分组名称').fill('工作'); await d.getByRole('button',{name:'创建',exact:true}).click();
  await d.getByLabel('待归类条目').selectOption({label:'sample'}); await d.getByLabel(/^归入/).selectOption('工作');
  const group=d.getByRole('group',{name:'工作组内策略'}); const resetResponse=p.waitForResponse(r=>r.url().endsWith('/api/miro/project-overrides') && r.request().method()==='PATCH'); await group.getByRole('button',{name:'恢复继承'}).click(); assert.ok((await resetResponse).ok()); await group.getByRole('checkbox',{name:'停用'}).waitFor(); assert.deepEqual(state(),{sibling:false});
  assert.ok(await d.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await picker.selectOption({value:'-1'}); await d.getByRole('button',{name:'sibling',exact:true}).first().waitFor();
  assert.equal(await d.getByRole('checkbox').count(),0); assert.equal(await d.getByRole('button',{name:'恢复继承'}).count(),0);
  console.log('PASS filtered source, mixed state, purpose reset isolation, keyboard tabs and 390px layout');
} finally { await browser.close(); }
