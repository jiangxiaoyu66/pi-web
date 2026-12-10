import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
const { computeStats, filterCapabilityRows, buildCapabilityTree, summarizeProjectCustomization } = await createJiti(import.meta.url).import('./miro-capability-tree.ts');
const row = (key, extra = {}) => ({ id: key, key, name: key, kind: 'Skill', cwd: '/demo', source: '/global/'+key, choice: 'inherit', original: true, enabled: true, canToggle: true, canReset: false, customization: 'inherited', isProjectCustomized: false, ...extra });
const customized = (key, kind, extra = {}) => row(key, { customization: kind, isProjectCustomized: true, ...extra });
function check(nodes) {
  for (const node of nodes) {
    assert.deepEqual(node.allRows, [...node.leaves, ...node.children.flatMap(child => child.allRows)]);
    assert.deepEqual(node.stats, computeStats(node.allRows));
    for (const child of node.children) assert.equal(child.depth, node.depth+1);
    check(node.children);
  }
}

test('stats ignore dormant changes and bubble all effective customization kinds', () => {
  const rows = [row('normal'), customized('own','project-only'), customized('off','blocked',{enabled:false}), customized('on','forced-on',{hasRoleFieldOverrides:true}), customized('tuned','role-tuned'), customized('fork','role-forked'), customized('dormant','blocked',{inactive:'shadowed'})];
  assert.deepEqual(computeStats(rows),{total:7,active:5,customized:5,blocked:1,forcedOn:1,projectOnly:1,tuned:3});
  assert.deepEqual(summarizeProjectCustomization(rows),{projectOnly:1,overridden:4,totalCustomized:5});
  assert.deepEqual(computeStats([]),{total:0,active:0,customized:0,blocked:0,forcedOn:0,projectOnly:0,tuned:0});
});

test('shared skill tree keeps loader scopes, nearest directories, npm groups and dormant rows', () => {
  const skill = (name, scope, kind, sourceLabel, directorySegments = []) => row(name, {
    skill:{scope,sourceLabel,plugin:kind==='plugin'?sourceLabel:undefined},
    rawSkill:{name,filePath:['/skills',...directorySegments,name+'.md'].join('/'),grouping:{scope,kind,sourceKey:sourceLabel,sourceLabel,rootKey:'/skills',directorySegments}},
  });
  const own=skill('own','project','local','local');
  const local=skill('nested','global','local','local',['development','test']);
  const pkg=skill('plugin','global','plugin','npm:demo',['a']);
  const path=skill('extra','path','path','custom');
  const fallback=row('legacy',{skill:{scope:'global',sourceLabel:'legacy'}});
  const dormant=row('shadow',{inactive:'shadowed',enabled:false});
  const rows=[pkg,dormant,local,own,path,fallback];
  const before=JSON.stringify(rows);
  const tree=buildCapabilityTree('Skill',rows);
  assert.equal(tree[0].label,'本项目专属');assert.equal(tree[0].nodeKind,'scope');
  assert.deepEqual(tree[0].children.find(node=>node.label==='本地技能').leaves,[own]);
  const global=tree.find(node=>node.label==='全局来源');
  assert.deepEqual(global.children.find(node=>node.label==='本地技能').children.find(node=>node.label==='test').leaves,[local]);
  assert.deepEqual(global.children.find(node=>node.label==='demo').leaves,[pkg]);
  assert.deepEqual(global.leaves,[fallback]);
  assert.equal(tree.at(-1).label,'未生效来源');assert.equal(tree.at(-1).defaultCollapsed,undefined);
  assert.equal(tree.flatMap(node=>node.allRows).length,rows.length);
  assert.equal(JSON.stringify(rows),before);check(tree);
});

test('MCP uses global category order and ignores project assignments', () => {
  const rows=['uncategorized','code','design','own','hidden'].map(name=>row(name,{kind:'MCP',definition:name==='own',...(name==='hidden'?{inactive:'untrusted',enabled:false}:{})}));
  const global={categories:[{id:'design',name:'设计'},{id:'code',name:'写代码'}],assignments:{design:'design',code:'code'}};
  const state={version:1,buckets:{'["global"]':global,'["project","/demo"]':{categories:[{id:'wrong',name:'错误分类'}],assignments:{code:'wrong'}}}};
  const tree=buildCapabilityTree('MCP',rows,{mcpCategories:state,cwd:'/demo'});
  assert.deepEqual(tree.map(node=>node.label),['本项目专属','设计','写代码','未分类','未生效来源']);
  assert.deepEqual(tree[2].leaves.map(row=>row.key),['code']);check(tree);
  assert.deepEqual(buildCapabilityTree('MCP',rows,{mcpCategories:{global}}).map(node=>node.label),tree.map(node=>node.label));
  assert.equal(filterCapabilityRows(rows,{kind:'MCP',filter:'all',query:'写代码',mcpCategories:state})[0].key,'code');
  const skeleton=buildCapabilityTree('MCP',[],{mcpCategories:{global:{...global,collapsed:['design']}}});
  assert.deepEqual(skeleton.map(node=>node.label),['设计','写代码']);
  assert.equal(skeleton[0].defaultCollapsed,true);assert.equal(skeleton[0].stats.total,0);check(skeleton);
});

test('agents and plugin groups preserve ownership, form and fold defaults', () => {
  const agents=['builtin','global','workspace','project'].map(scope=>row(scope,{kind:'子代理',profile:{scope}}));
  const tree=buildCapabilityTree('子代理',agents);
  assert.deepEqual(tree.map(node=>node.label),['本项目专属与已派生','继承自全局','内置角色']);
  assert.equal(tree[1].stats.total,2);check(tree);
  const plugins=['global','project'].flatMap(scope=>['package','extension'].map(form=>row(`${scope}:${form}`,{kind:'插件',plugin:{scope,form}})));
  const groups=buildCapabilityTree('插件',plugins);
  assert.deepEqual(groups.map(node=>node.label), ['扩展', '项目', '全局']);
  assert.deepEqual(groups.map(node => node.leaves.map(row => `${row.plugin.scope}:${row.plugin.form}`)), [
    ['global:extension', 'project:extension'], ['project:package'], ['global:package'],
  ]);
  check(groups);
  assert.deepEqual(buildCapabilityTree('Skill',[]),[]);
});

test('agent directories match settings and project group writes stay isolated', async () => {
  const jiti = createJiti(import.meta.url, { alias: { '@': process.cwd() } });
  const { buildAgentProfileTree } = await jiti.import('./agent-profile-tree.ts');
  const { planBatchToggleCapabilities, batchToggleCapabilities } = await jiti.import('./miro-project-capabilities.ts');
  const agent = (id, scope, filePath, extra = {}) => row(id, {
    kind: '子代理', profile: { name: id, scope, filePath }, source: filePath,
    enabled: false, ...extra,
  });
  const a = agent('explore', 'global', '/global/agents/research/Explore.md');
  const locked = agent('locked', 'global', '/global/agents/research/Locked.md', { canToggle: false });
  const other = agent('other', 'global', '/global/agents/backend/Other.md');
  const workspace = agent('workspace', 'workspace', '/workspace/agents/research/Explore.md');
  const project = agent('project', 'project', '/demo/.pi/agents/research/Explore.md');
  const dormant = agent('shadow', 'global', '/global/agents/research/Shadow.md', { inactive: 'shadowed' });
  const rows = [a, locked, other, workspace, project, dormant];
  const before = JSON.stringify(rows);
  const tree = buildCapabilityTree('子代理', rows);
  check(tree);
  const global = tree.find(node => node.label === '继承自全局');
  const research = global.children.find(node => node.sourceTitle === '/global/agents/research');
  assert.deepEqual(research.allRows, [a, locked]);
  assert.deepEqual(global.children.map(node => node.label), ['research', 'backend', 'research']);
  assert.equal(new Set(global.children.map(node => node.id)).size, 3);
  const expected = buildAgentProfileTree([a.profile, locked.profile, other.profile, workspace.profile]);
  assert.deepEqual(global.children.map(node => node.sourceTitle), expected.flatMap(root => root.children.map(node => node.directory)));
  assert.deepEqual(tree.at(-1).allRows, [dormant]);
  assert.equal(tree.at(-1).defaultCollapsed, true);
  assert.deepEqual(planBatchToggleCapabilities('/demo', research.allRows, true).targets, [a]);
  const searched = filterCapabilityRows(rows, { kind: '子代理', query: 'research', filter: 'all' });
  assert.ok(searched.includes(a));
  assert.ok(!searched.includes(other));
  const requests = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body), method: options.method });
    return new Response('{}', { status: 200 });
  };
  try {
    const report = await batchToggleCapabilities('/demo', research.allRows, true);
    assert.equal(report.updated, 1);
    assert.deepEqual(requests, [{ url: '/api/miro/project-overrides', method: 'PATCH', body: { cwd: '/demo', kind: 'agents', name: 'explore', enabled: true } }]);
  } finally { globalThis.fetch = previousFetch; }
  assert.equal(JSON.stringify(rows), before);
});

test('filter is case-insensitive across names, paths, package labels and directory segments', () => {
  const rows=[row('Alpha'),row('Beta',{source:'/Development/beta',enabled:false}),customized('Gamma','blocked',{enabled:false,skill:{sourceLabel:'npm:Example',plugin:'Package'},rawSkill:{grouping:{directorySegments:['Backend']}}}),row('Dormant',{inactive:'shadowed',enabled:true}),row('other',{kind:'MCP'})];
  const find=(query,filter='all')=>filterCapabilityRows(rows,{kind:'Skill',query,filter}).map(row=>row.key);
  assert.deepEqual(find('ALPHA'),['Alpha']);assert.deepEqual(find('development'),['Beta']);
  for (const q of ['example','package','backend']) assert.deepEqual(find(q),['Gamma']);
  assert.deepEqual(find('','active'),['Alpha']);assert.deepEqual(find('','customized'),['Gamma']);
});
