import test from 'node:test';
import assert from 'node:assert/strict';
import { createJiti } from 'jiti';
const { inheritPluginCategories, pluginGroupKey: key } = await createJiti(import.meta.url, {tsconfigPaths:true}).import('./plugin-group-model.ts');
const sources=['npm:pi-lens','npm:@lnilluv/pi-ralph-loop','npm:@chankov/agent-fleet','npm:@zenobius/pi-worktrees'];
const categories=[{id:'runtime',name:'运行与管理'},{id:'agents',name:'Agent 与任务'},{id:'files',name:'文件与改动'},{id:'custom',name:'项目专属'}];
test('four independent project packages inherit global category across version spelling without changing stored assignments',()=>{
 const assignments=Object.fromEntries(sources.map((s,i)=>[key('global','package',s),['runtime','agents','agents','files'][i]]));
 const bucket={categories,assignments};
 const before=JSON.stringify(bucket);
 const projects=sources.map(s=>key('project','package',s+'@2.0'));
 const result=inheritPluginCategories(bucket,projects);
 assert.deepEqual(projects.map(p=>result.assignments[p]),['runtime','agents','agents','files']);
 assert.equal(JSON.stringify(bucket),before);
 assert.equal(result.assignments[key('project','extension',sources[0])],undefined);
});
test('exact and canonical project assignments override inheritance and remain isolated between cwd buckets',()=>{
 const global=key('global','package',sources[0]);
 const project=key('project','package',sources[0]);
 const versioned=key('project','package',sources[0]+'@4');
 const a={categories,assignments:{[global]:'runtime',[project]:'custom'}};
 const b={categories,assignments:{[global]:'runtime'}};
 assert.equal(inheritPluginCategories(a,[project,versioned]).assignments[versioned],'custom');
 assert.equal(inheritPluginCategories(a,[project]).assignments[project],'custom');
 assert.equal(inheritPluginCategories(b,[project]).assignments[project],'runtime');
 assert.equal(a.assignments[global],'runtime');
 assert.equal(b.assignments[project],undefined);
});
test('metadata category fallback matches existing category, never guesses by extension basename',()=>{
 const global=key('global','package',sources[0]);
 const project=key('project','package',sources[0]+'@2');
 const metadata={[global]:{category:'运行与管理'}};
 const result=inheritPluginCategories({categories,assignments:{}},[project,key('project','extension',sources[0])],metadata);
 assert.equal(result.assignments[project],'runtime');
 assert.equal(Object.keys(result.assignments).length,1);
});
