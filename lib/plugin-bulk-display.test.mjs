import test from 'node:test';
import assert from 'node:assert/strict';
import { createJiti } from 'jiti';
const {displayBulkPackages} = await createJiti(import.meta.url).import('./plugin-bulk-display.ts');
const pkg = (source, extra={})=>({source,scope:'global',disabled:true,filtered:true,installedPath:'/fixture',...extra});
test('bulk UI excludes deprecated/archive/project/missing; disables never destroy filters',()=>{
 const packages = [pkg('normal'),pkg('deprecated'),pkg('archived'),pkg('project',{scope:'project'}),pkg('missing',{installedPath:undefined}),pkg('filtered',{disabled:false}),pkg('enabled',{disabled:false,filtered:false})];
 const metadata = {version:1,entries:{'["global","package","deprecated"]':{purpose:'',deprecated:true},'["global","package","archived"]':{purpose:'',deprecated:false,archived:'/archive'}}};
 assert.deepEqual(displayBulkPackages(packages,metadata,true),[{source:'normal',scope:'global'}]);
 assert.deepEqual(displayBulkPackages(packages,metadata,false),[{source:'enabled',scope:'global'}]);
 assert.deepEqual(displayBulkPackages(packages,{version:1,entries:{...metadata.entries,'["global","package","normal"]':{purpose:'',deprecated:true}}},true),[]);
});
