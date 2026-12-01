import assert from 'node:assert/strict';
import test from 'node:test';
import { capabilitySourceFile } from './capability-source-file.ts';
import { editorUri } from './editor-links.ts';

test('only file-backed sources yield editor targets; profile labels and package directories do not', () => {
  const path = '/example/文件 #1.md';
  for (const row of [{ kind: 'Skill', source: path }, { kind: 'MCP', source: path },
    { kind: '子代理', source: '全局 · ' + path, profile: { filePath: path } },
    { kind: '插件', source: path, plugin: { form: 'extension' } }]) {
    assert.equal(capabilitySourceFile(row), path);
  }
  assert.equal(capabilitySourceFile({ kind: '子代理', source: '内置 · scout', profile: {} }), null);
  assert.equal(capabilitySourceFile({ kind: '插件', source: '/absolute/package', plugin: { form: 'package' } }), null);
});

test('network paths, URIs and non-path labels cannot launch a protocol handler', () => {
  for (const source of ['//share/foo', 'https://host/file', 'npm:example', 'label']) {
    assert.equal(editorUri('cursor', { path: capabilitySourceFile({ kind: 'Skill', source }) }), null);
  }
});
