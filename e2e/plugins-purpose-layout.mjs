import { chromium, expect } from 'playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { authenticateLocalContext, localBrowserAuth } from './local-server-auth.mjs';
const base='http://127.0.0.1:30142', dir='/tmp/pi-web-plugin-purpose/review'; mkdirSync(dir,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
 const context=await browser.newContext({...localBrowserAuth(base),viewport:{width:1440,height:1000},serviceWorkers:'block'});
 await authenticateLocalContext(context,base);
 await context.addInitScript(()=>localStorage.setItem('pi-locale','zh-CN'));
 await context.route('**/api/**',route=>['GET','HEAD'].includes(route.request().method())?route.continue():route.fulfill({status:409,json:{error:'Read only review'}}));
 const catalog=await (await context.request.get(`${base}/api/sessions`)).json();
 const session=catalog.sessions.find(s=>s.cwd?.endsWith('/pi-web')); if(!session) throw Error('No project session');
 const page=await context.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`${base}/?session=${session.id}`,{waitUntil:'domcontentloaded'});
 await expect(page.getByRole('button',{name:'技能',exact:true}).first()).toBeEnabled({timeout:30000});
 await page.getByRole('button',{name:'设置',exact:true}).click();
 await page.getByRole('button',{name:'插件',exact:true}).click();
 const panel=page.getByRole('dialog',{name:'设置',exact:true});
 await expect(panel.locator('.plugin-category-row').first()).toBeVisible({timeout:30000});
 const measurements=[];
 for(const width of [1440,390,320]) {
  await page.setViewportSize({width,height:width===1440?1000:844});
  await page.waitForTimeout(300);
  const list=panel.locator('.config-sidebar').filter({visible:true});
  await list.evaluate(el=>el.scrollTop=0);
  const metrics=await list.evaluate(el=>({width:el.clientWidth,scrollWidth:el.scrollWidth,toolbarHeight:el.querySelector('.plugin-bulk-toolbar')?.getBoundingClientRect().height,rows:[...el.querySelectorAll('.plugin-category-row')].filter(r=>r.getBoundingClientRect().height).slice(0,14).map(r=>{const n=r.querySelector('.config-sidebar-text'), rect=n.getBoundingClientRect();return {name:n.textContent,nameWidth:rect.width,rowHeight:r.getBoundingClientRect().height,whiteSpace:getComputedStyle(n).whiteSpace,ellipsis:getComputedStyle(n).textOverflow};})}));
  if(metrics.scrollWidth>metrics.width+1 || metrics.toolbarHeight>48 || metrics.rows.length<5 || metrics.rows.some(r=>r.nameWidth<100 || r.rowHeight>44 || r.whiteSpace!=='nowrap' || r.ellipsis!=='ellipsis')) throw Error(`Layout failure ${width}: ${JSON.stringify(metrics)}`);
  measurements.push({viewport:width,...metrics});
  await page.screenshot({path:`${dir}/zh-${width}.png`});
  await panel.locator('.plugin-management-section > summary').filter({hasText:/^在用$/}).click();
  await list.evaluate(el=>el.scrollTop=0);
  const archive=panel.locator('.plugin-category-row').filter({hasText:'ask-user.ts'}).first();
  await expect(archive).toBeVisible();
  const archiveName=await archive.locator('.config-sidebar-text').evaluate(el=>({width:el.getBoundingClientRect().width,whiteSpace:getComputedStyle(el).whiteSpace}));
  if(archiveName.width<100 || archiveName.whiteSpace!=='nowrap') throw Error('Archived name column differs');
  await page.screenshot({path:`${dir}/zh-${width}-deprecated.png`});
  await panel.locator('.plugin-management-section > summary').filter({hasText:/^在用$/}).click();
 }
 writeFileSync(`${dir}/measurements.json`,JSON.stringify(measurements,null,2));
 if(errors.length) throw Error(errors.join('\n'));
 console.log('PASS Chinese 1440/390/320 layout: >=5 name rows, name width >=100px, single-line ellipsis, row <=44px, toolbar <=48px; no page errors');
} catch(e) {console.error(String(e.message).slice(0,1500));process.exitCode=1;} finally {await browser.close();}
