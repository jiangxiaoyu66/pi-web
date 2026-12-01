import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import React from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('./ProjectCapabilitiesDialog.tsx', import.meta.url), 'utf8').replace('function ProjectContent(', 'export function ProjectContent(');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const settle = () => new Promise(resolve => setImmediate(resolve));
function nodes(tree) { return !tree || typeof tree !== 'object' ? [] : [tree, ...React.Children.toArray(tree.props?.children).flatMap(nodes)]; }
function mount(rows, kind = 'Skill') {
  const states = [{ rows, trusted: true, mcpResponse: {} }]; let cursor = 0; let reads = 0;
  const hooks = { ...React, useState(initial) { const i = cursor++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; }, useRef(initial) { const i = cursor++; return states[i] ??= { current: initial }; }, useCallback: fn => fn, useEffect() {}, useId: () => 'id' };
  const Tree = () => null;
  const dummy = () => null;
  const deps = {
    react: hooks,
    '../../hooks/useI18n': { useI18n: () => ({ t: key => key }) },
    '../../lib/miro-capability-stats': { projectSummaryCounts: items => ({ total: items.length, active: 0 }) },
    '../../lib/miro-project-capabilities': { capabilityKinds: ['Skill'], loadProjectCapabilitiesSnapshot: async () => { reads++; return { rows, trusted: true, mcpResponse: {} }; } },
    '../../lib/miro-capability-tree': { buildCapabilityTree: () => [], computeStats: () => ({ active: 0, total: rows.length }), filterCapabilityRows: value => value },
    '../../lib/miro-skill-sidebar': { uniqueSidebarSkills: value => value.filter(row => row.kind === 'Skill') },
    '../../hooks/useMcpCategories': { useMcpCategories: () => ({ preferences: {} }) },
    './CapabilityPrimitives': { CapabilityTreeList: Tree, CapabilitySwitch: dummy, DiffFilterBar: dummy },
    './ProjectCapabilitiesDialog.module.css': { default: {} },
  };
  const exports = {};
  new Function('require', 'exports', compiled)(id => deps[id] ?? (id === 'react/jsx-runtime' ? require(id) : new Proxy({}, { get: () => dummy })), exports);
  const props = { selected: { root: '/project', name: 'project' }, options: [], kind, setKind() {}, onClose() {}, onSettings() {}, titleId: 'title' };
  const view = () => { cursor = 0; return exports.ProjectContent(props); };
  const group = () => nodes(view()).find(node => node.type === Tree).props.onGroupBatch;
  return { view, group, reads: () => reads };
}
const row = (i, extra = {}) => ({ id: String(i), name: `skill${i}`, source: `/skills/${i}/SKILL.md`, kind: 'Skill', ...extra });

test('opening and filtering MCP does not write or test a connection', async t => {
  const calls = []; t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); return Response.json({}); });
  const host = mount([row(0, { kind: 'MCP' })], 'MCP');
  nodes(host.view()).find(n => n.props?.onFilterChange).props.onFilterChange('active');
  host.view(); await settle(); assert.deepEqual(calls, []);
});

test('five skill group cancellation makes no skill requests', async t => {
  const calls = []; t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); return Response.json({}); });
  globalThis.window = { confirm: () => false };
  const host = mount([]); host.group()('group', Array.from({ length: 5 }, (_, i) => row(i)), true);
  await settle(); assert.equal(calls.length, 0);
});

test('group with unsupported skill refuses visibly without writing', async t => {
  const calls = []; t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); return Response.json({}); });
  const host = mount([]); host.group()('group', [row(1), row(2, { inactive: 'shadowed' })], true);
  await settle(); assert.equal(calls.length, 0);
  assert.match(nodes(host.view()).find(n => n.props?.role === 'alert').props.children.join(''), /不可操作.*未修改/);
});

test('failed batch shows error not success and reread refreshes snapshot', async t => {
  const calls = []; t.mock.method(globalThis, 'fetch', async (url, init) => { calls.push([url, init]); return init?.method === 'PATCH' ? Response.json({ error: 'conflict' }, { status: 409 }) : Response.json({ choice: 'inherit' }); });
  const host = mount([]); host.group()('group', [row(1)], true); await settle();
  assert.equal(calls.filter(([, init]) => init?.method === 'PATCH').length, 1);
  let tree = host.view(); const alert = nodes(tree).find(n => n.props?.role === 'alert');
  assert.match(alert.props.children.join(''), /conflict/);
  assert.equal(nodes(tree).some(n => n.props?.role === 'status' && typeof n.props.children === 'string' && n.props.children.includes('已保存')), false);
  nodes(alert).find(n => n.type === 'button').props.onClick(); await settle();
  assert.equal(host.reads(), 1); tree = host.view(); assert.equal(nodes(tree).some(n => n.props?.role === 'alert'), false);
});
