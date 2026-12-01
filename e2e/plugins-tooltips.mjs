import { chromium, expect } from 'playwright/test';
import { mkdirSync } from 'node:fs';
import { authenticateLocalContext, localBrowserAuth } from './local-server-auth.mjs';
const base='http://127.0.0.1:30142',dir='/tmp/pi-web-plugin-purpose/tooltips';mkdirSync(dir,{recursive:true});
const source='npm:@tooltip-fixture/a-very-long-full-plugin-source-name-that-must-remain-accessible@0.48.0';
const path='/fixture/extensions/a-very-long-local-extension-name-for-full-identity-tooltip.ts';
const archive='/fixture/archive/a-very-long-archived-extension-name-with-full-identity.ts';
const category='很长的用途类别名称，用于验证完整原始分类名称提示';
const totals={extensions:0,skills:0,prompts:0,themes:0};
const browser=await chromium.launch({headless:true,channel:'chrome'});
try {
 const context=await browser.newContext({...localBrowserAuth(base),viewport:{width:1440,height:1000},serviceWorkers:'block'});await authenticateLocalContext(context,base);
 await context.addInitScript(()=>localStorage.setItem('pi-locale','zh-CN'));
 const catalog=await (await context.request.get(`${base}/api/sessions`)).json();const session=catalog.sessions.find(s=>s.cwd?.endsWith('/pi-web'));
 const bucketKey=JSON.stringify(['project',session.cwd]);
 await context.route('**/api/**',route=>{
  const p=new URL(route.request().url()).pathname;
  if(route.request().method()!=='GET') return route.fulfill({status:409,json:{error:'Mock read-only verification'}});
  if(p==='/api/plugins')return route.fulfill({json:{packages:[{source,scope:'global',disabled:false,filtered:false,installedPath:'/fixture/npm',version:'0.48.0',status:'installed',counts:totals,resources:[]}],standaloneExtensions:[{name:'a-very-long-local-extension-name-for-full-identity-tooltip',scope:'global',path,enabled:true}],totals,diagnostics:[],projectResourcesLoaded:true}});
  if(p==='/api/plugins/display')return route.fulfill({json:{version:1,entries:{[JSON.stringify(['global','extension',archive])]:{source:archive,archived:archive,purpose:'归档用途',deprecated:true}}}});
  if(p==='/api/plugin-groups/categories')return route.fulfill({json:{exists:true,preferences:{version:1,buckets:{[bucketKey]:{categories:[{id:'long',name:category}],assignments:Object.fromEntries([['package',source],['extension',path],['extension',archive]].map(([form,s])=>[JSON.stringify(['global',form,s]),'long'])),collapsed:[]}}}}});
  return route.continue();
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`${base}/?session=${session.id}`,{waitUntil:'domcontentloaded'});await expect(page.getByRole('button',{name:'技能',exact:true}).first()).toBeEnabled({timeout:30000});
 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'插件',exact:true}).click();
 const panel=page.getByRole('dialog',{name:'设置',exact:true});
 for(const identity of [source,path,archive]) {
  const row=panel.locator('.plugin-category-row > .config-sidebar-item').filter({has:page.locator('.config-sidebar-text')}).filter({visible:true});
  const target=row.locator(`xpath=self::*[@title=${JSON.stringify(identity)}]`);
  await expect(target).toHaveCount(1);await expect(target).toHaveAttribute('aria-label',identity);await target.hover();
 }
 await expect(panel.locator('.mcp-category-title').first()).toHaveAttribute('title',category);
 await expect(panel.locator('.mcp-category-title').first()).toHaveAttribute('aria-label',category);
 await panel.getByRole('button',{name:source,exact:true}).click();
 await expect(panel.locator('.config-detail-grid-value').filter({hasText:'已安装·无可用资源'})).toBeVisible();
 await expect(panel.getByText('已安装 0.48.0',{exact:true})).toBeVisible();
 await expect(panel.locator('.config-detail').getByText('按当前目录与配置解析资源，不代表当前会话已重载或执行插件。',{exact:true})).toBeVisible();
 await page.screenshot({path:`${dir}/desktop.png`});
 await panel.getByRole('tab',{name:'按来源',exact:true}).click();
 for(const identity of [source,path]) await expect(panel.getByRole('button',{name:identity,exact:true})).toHaveAttribute('title',identity);
 await panel.getByRole('tab',{name:'按分组',exact:true}).click();
 await page.setViewportSize({width:390,height:844});
 const info=panel.locator('.plugin-category-row').filter({has:page.getByRole('button',{name:archive,exact:true})}).locator('.plugin-purpose-detail > summary');
 await expect(info).toHaveAttribute('title',archive);await info.click();
 await expect(panel.getByText(archive,{exact:true}).first()).toBeVisible();
 await page.screenshot({path:`${dir}/phone-390.png`});
 if(errors.length)throw Error(errors.join('\n'));console.log('PASS source/group package, local, archive and category full title/aria; hover; mobile full identity; installed status vs version and resolution explanation. No real writes.');
} catch(e){console.error(String(e.message).slice(0,1600));process.exitCode=1;}finally{await browser.close();}
