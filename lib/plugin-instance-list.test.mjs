import test from 'node:test';
import assert from 'node:assert/strict';
import { createJiti } from 'jiti';
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { pluginInstanceList, pluginSourceName } = await jiti.import('./plugin-instance-list.ts');
const { pluginGroupKey, pluginDisplayEntry } = await jiti.import('./plugin-group-model.ts');
const sources = ['npm:pi-lens','npm:@lnilluv/pi-ralph-loop','npm:@chankov/agent-fleet','npm:@zenobius/pi-worktrees'];
const pkg = (source, scope, installedPath) => ({source, scope, installedPath, resources: []});
test('four inherited project deltas retain global metadata identity in every cwd', () => {
  for (const cwd of ['/project/a','/project/b']) {
    const global = sources.map(source => pkg(source, 'global', '/agent/'+source));
    const project = global.map(p => ({...p, scope:'project'}));
    const entries = sources.map(source => ({source,autoload:false,skills:['!**']}));
    const result = pluginInstanceList([...project,...global],[],entries);
    assert.deepEqual(result.packages,global,cwd);
    const metadata = Object.fromEntries(sources.map((s,i)=>[pluginGroupKey('global','package',s),{deprecated:i>0,purpose:s}]));
    assert.deepEqual(result.packages.map(p=>metadata[pluginGroupKey(p.scope,'package',p.source)].deprecated),[false,true,true,true]);
  }
});
test('source version normalization needs same installation and an explicit inheritance delta', () => {
  const global = pkg('npm:pi-lens@1.0','global','/agent/lens');
  const project = pkg('npm:pi-lens','project','/agent/lens');
  assert.equal(pluginSourceName('npm:@scope/name@2'),'npm:@scope/name');
  assert.equal(pluginSourceName('npm:@scope/name'),'npm:@scope/name');
  assert.equal(pluginInstanceList([global,project],[],[{source:project.source,autoload:false}]).packages.length,1);
  assert.equal(pluginInstanceList([global,project],[],[project.source]).packages.length,2);
  assert.equal(pluginInstanceList([global,{...project,installedPath:'/project/node_modules/lens'}],[],[{source:project.source,autoload:false}]).packages.length,2);
  assert.equal(pluginInstanceList([project],[],[{source:project.source,autoload:false}]).packages.length,1);
});
test('project metadata inherits global purpose/deprecation across source versions, with isolated overrides', () => {
  for (const source of sources) {
    const globalKey = pluginGroupKey('global','package',source);
    const projectKey = pluginGroupKey('project','package',source+'@2');
    const entries = {[globalKey]:{purpose:'global',deprecated:true}};
    assert.equal(pluginDisplayEntry(entries,projectKey).deprecated,true);
    entries[projectKey]={purpose:'project',deprecated:false};
    assert.equal(pluginDisplayEntry(entries,projectKey).purpose,'project');
    assert.equal(entries[globalKey].purpose,'global');
    assert.equal(pluginDisplayEntry(entries,pluginGroupKey('project','extension',source)),undefined);
  }
});
test('an exact package extension discovered again is not a standalone instance', () => {
  const p = {...pkg('npm:pi-lens','global','/agent/lens'),resources:[{kind:'extension',path:'/agent/lens/index.js'}]};
  const extensions = [{path:'/agent/lens/index.js',scope:'project'},{path:'/project/lens/index.js',scope:'project'}];
  assert.deepEqual(pluginInstanceList([p],extensions,[]).standaloneExtensions,[extensions[1]]);
});
