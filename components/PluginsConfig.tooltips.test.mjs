import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createJiti } from 'jiti';
const read = name => readFile(new URL(name,import.meta.url),'utf8');
test('source and grouped rows preserve full source/path in native and accessible names',async()=>{
 const plugins=await read('./PluginsConfig.tsx'), views=await read('./PluginCategoryViews.tsx'), categories=await read('./McpCategoryList.tsx');
 assert.match(plugins,/title=\{pkg.source\} aria-label=\{pkg.source\}/);
 assert.match(plugins,/title=\{extension.path\} aria-label=\{extension.path\}/);
 assert.match(views,/title=\{e.source\} aria-label=\{e.source\}/);
 assert.match(views,/title=\{JSON.parse\(row.key\)\[2\]\}/);
 assert.match(categories,/title=\{category.name\} aria-label=\{category.name\}/);
 assert.match(plugins,/t\('plugins.resolutionHint'\)/);
 const standalone = plugins.slice(plugins.indexOf('function StandaloneExtensionDetail'),plugins.indexOf('export function PluginsConfig'));
 assert.match(standalone,/t\('plugins.configurationEnabled'\)/);
 assert.match(standalone,/t\('plugins.configurationHint'\)/);
 assert.doesNotMatch(standalone,/statusLabel\(status, t\)|\? "loaded"/);
 assert.match(plugins,/actualState: extension.enabled \? t\('plugins.configurationEnabled'\)/);
 assert.match(plugins,/if \(status === "installed"\) return "var\(--text-muted\)"/);
 assert.match(plugins,/pkg.status === 'installed'[\s\S]*?t\('plugins.installedHint'\)/);
 assert.match(views,/<label><input type="checkbox" name="deprecated"[\s\S]*?<small[^>]*>\{t\('plugins.managementHint'\)\}<\/small><\/label>/);
});
test('three locales describe resolution, leaving installed-version formatting separate',async()=>{
 const jiti=createJiti(import.meta.url);
 for(const [file,key,resolved,installed] of [['en','enLocale','Resources resolved','Installed · no available resources'],['zh-CN','zhCNLocale','资源已解析','已安装·无可用资源'],['zh-TW','zhTWLocale','資源已解析','已安裝·無可用資源']]) {
  const m=(await jiti.import(`../lib/i18n/messages/${file}.ts`))[key].messages;
  assert.equal(m['plugins.status.loaded'],resolved); assert.equal(m['plugins.status.installed'],installed);
  assert.ok(m['plugins.resolutionHint']); assert.ok(m['plugins.configurationEnabled']); assert.notEqual(m['plugins.configurationEnabled'],resolved);
  assert.ok(m['plugins.configurationHint']); assert.ok(m['plugins.installedHint']); assert.ok(m['plugins.managementHint']);
  assert.ok(m['i18n.installedVersion'].includes('{version}')); assert.notEqual(m['i18n.installedVersion'],installed);
 }
 const api=await read('../app/api/plugins/route.ts');
 assert.match(api,/status: disabled \? "disabled" : resourceCount > 0 \? "loaded" : pkg.installedPath \? "installed" : "missing"/);
});
