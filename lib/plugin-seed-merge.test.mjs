import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJiti } from 'jiti';
test('existing buckets gain only missing seeds, preserving names, memberships and folding; repeat is byte-identical', async () => {
 const root = await mkdtemp(join(tmpdir(),'plugin-seeds-')); const old = process.env.PI_CODING_AGENT_DIR; process.env.PI_CODING_AGENT_DIR = root;
 try {
 const jiti = createJiti(import.meta.url,{moduleCache:false});
 const display = await jiti.import('./plugin-display-file.ts'); const file = await jiti.import('./mcp-categories-file.ts');
 const a = JSON.stringify(['global','package','npm:a']), b = JSON.stringify(['global','package','npm:b']);
 const bucketKey = '["project","/fixture"]';
 for (const operation of [{type:'create',id:'custom',name:'My name'}, {type:'move',serverName:a,categoryId:'custom'}, {type:'collapse',id:'custom',collapsed:true}]) await file.updateMcpCategoriesFile({version:1,operation:{...operation,bucketKey}},'plugin-groups');
 await display.updatePluginDisplay(s => { s.entries[a] = {purpose:'A',deprecated:true,category:'Seed'}; s.entries[b] = {purpose:'B',deprecated:true,category:'Seed'}; });
 const request = {version:1,operation:{type:'collapse',bucketKey,id:'',collapsed:false}};
 const merged = await file.updateMcpCategoriesFile(request,'plugin-groups',true);
 const bucket = merged.preferences.buckets[bucketKey];
 assert.equal(bucket.assignments[a],'custom'); assert.equal(bucket.categories.find(c=>c.id==='custom').name,'My name'); assert.ok(bucket.collapsed.includes('custom')); assert.ok(bucket.assignments[b]);
 const before = await readFile(file.getMcpCategoriesPath('plugin-groups'),'utf8');
 await file.updateMcpCategoriesFile(request,'plugin-groups',true);
 assert.equal(await readFile(file.getMcpCategoriesPath('plugin-groups'),'utf8'),before);
 } finally { if(old===undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR=old; await rm(root,{recursive:true,force:true}); }
});
