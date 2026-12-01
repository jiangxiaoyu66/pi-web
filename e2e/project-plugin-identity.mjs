import { chromium, expect } from 'playwright/test';
import { authenticateLocalContext } from './local-server-auth.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
const base=process.env.PI_WEB_E2E_BASE_URL || 'http://127.0.0.1:30142';
const cwd=process.env.PI_WEB_E2E_CWD;
if (!cwd) throw new Error('Set PI_WEB_E2E_CWD to the read-only test project');
const projectLabel=process.env.PI_WEB_E2E_PROJECT_LABEL || basename(cwd);
const out='/tmp/pi-web-project-plugin-identity-category'; mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
 const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
 await authenticateLocalContext(context,base);
 await context.route('**/api/**',r=>['GET','HEAD'].includes(r.request().method())?r.continue():r.abort());
 const p=await context.newPage(); await p.goto(base); const group=p.locator('[data-row-key]').filter({hasText:new RegExp(`^${projectLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)}).first();
 await expect(group).toBeVisible(); await group.hover(); await group.locator('[aria-haspopup="menu"]').click();
 await p.getByText('管理项目能力',{exact:true}).click();
 const d=p.getByRole('dialog',{name:'项目能力'});
 await d.getByRole('tab',{name:/^插件/}).click();
 await expect(d.locator('.plugin-management-section')).toHaveCount(2,{timeout:30000});
 const sources=['npm:pi-lens','npm:@lnilluv/pi-ralph-loop','npm:@chankov/agent-fleet','npm:@zenobius/pi-worktrees'];
 const facts={};
 for(const [i,source] of sources.entries()){
  const section=d.locator('.plugin-management-section').nth(i===0?0:1);
  const rows=section.locator('.plugin-category-row').filter({has: p.locator(`.plugin-purpose-detail > summary[title="${source}"]`)});
  await expect(rows).toHaveCount(2);
  const expectedCategory=['运行与管理','Agent 与任务','Agent 与任务','文件与改动'][i];
  const readCategories=()=>rows.evaluateAll(elements=>elements.map(el=>el.closest('.mcp-category-section')?.querySelector('.mcp-category-title')?.getAttribute('title')));
  await expect.poll(readCategories).toEqual([expectedCategory,expectedCategory]);
  const actualCategories=await readCategories();
  facts[source]={count:await rows.count(),deprecated:i>0,categories:actualCategories};
 }
 const data=await(await context.request.get(base+'/api/plugins?cwd='+encodeURIComponent(cwd))).json();
 facts.packages=data.packages.length;facts.standaloneExtensions=data.standaloneExtensions.length;
 facts.tabs=await d.locator('button').allTextContents();
 await p.screenshot({path:out+'/desktop.png'});
 await d.locator('.plugin-management-section').nth(1).locator('.plugin-purpose-detail > summary[title="npm:@chankov/agent-fleet"]').last().scrollIntoViewIfNeeded();
 await p.screenshot({path:out+'/deprecated.png'});
 writeFileSync(out+'/results.json',JSON.stringify(facts,null,2)); console.log(JSON.stringify(facts,null,2));
} finally {await browser.close();}
