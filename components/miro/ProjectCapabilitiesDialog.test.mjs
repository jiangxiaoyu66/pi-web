import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { createJiti } from 'jiti';

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('.module.css')) return nextLoad(url, context);
    return { format: 'module', shortCircuit: true, source: 'export default new Proxy({}, { get: (_, key) => String(key) });' };
  },
});

const jiti = createJiti(import.meta.url, { jsx: { runtime: 'automatic' }, tsconfigPaths: true });
const React = await jiti.import('react');
const { renderToStaticMarkup } = await jiti.import('react-dom/server');
const { I18nProvider } = await jiti.import('@/hooks/useI18n');
const { default: ProjectCapabilitiesDialog } = await jiti.import('./ProjectCapabilitiesDialog.tsx');

const dialogSource = readFileSync(new URL('./ProjectCapabilitiesDialog.tsx', import.meta.url), 'utf8');

function renderDialog(props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ProjectCapabilitiesDialog, {
        cwd: '/work/oneai-desktop-service',
        name: 'oneai-desktop-service',
        projects: [
          { root: '/work/oneai-desktop-service', name: 'oneai-desktop-service' },
          { root: '/work/pi-web', name: 'pi-web' },
        ],
        onSettings() {},
        onClose() {},
        ...props,
      }),
    ),
  );
}

test('renders unified independent modal shell without purpose tabs or read-only all-projects mode', () => {
  const html = renderDialog();
  assert.match(html, /项目能力/);
  assert.match(html, /全局设置 ↗/);
  assert.match(html, /oneai-desktop-service/);
  assert.match(html, /pi-web/);
  assert.doesNotMatch(html, /所有项目（只读）|按用途|管理用途分组|PurposeGrouping/);
  assert.match(html, />技能</);
  assert.match(html, />子代理</);
  assert.match(html, />MCP</);
  assert.match(html, />插件</);
  assert.match(html, />项目指令</);
  // Prompt tab never renders a bogus "1" project count before prompt files load.
  assert.doesNotMatch(html, />项目指令<span[^>]*>1</);
});

test('includes enabled counts and in-place add button without a policy filter', () => {
  const html = renderDialog();
  assert.match(html, /已启用/);
  assert.doesNotMatch(html, /本项目改动|跟随全局|项目改动颜色图例/);
  assert.match(html, /\+ 添加到本项目/);
});

test('project capability plugin groups have neither active nor read-only switches', () => {
  assert.doesNotMatch(dialogSource, /ConfigSidebarGroupSwitch|renderGroupAside/);
  assert.match(dialogSource, /editable=\{trusted && kind !== '插件'\}/);
  assert.match(dialogSource, /onGroupBatch=\{kind === '插件' \? undefined/);
  assert.match(dialogSource, /openSettings\('plugins'\)/);
});

test('dialog wiring honors zero-global-mutation architecture and honest skill semantics', () => {
  assert.match(dialogSource, /loadProjectCapabilitiesSnapshot/);
  assert.match(dialogSource, /useMcpCategories/);
  assert.match(dialogSource, /buildCapabilityTree/);
  assert.match(dialogSource, /CapabilitySwitch/);
  assert.match(dialogSource, /toggleCapability\(cwd, selectedRow, enabled\)/);
  assert.match(dialogSource, /CapabilitySourceRow/);
  assert.doesNotMatch(dialogSource, /TriStatePolicyControl|policyValue|纯继承/);
  assert.match(dialogSource, /ProjectSubagentDetail/);
  assert.match(dialogSource, /ProjectSubagentCreateForm/);
  assert.match(dialogSource, /ProjectAddCapabilityPanel/);
  assert.doesNotMatch(dialogSource, /ProjectPluginActions/);
  assert.match(dialogSource, /在全局设置中管理插件/);
  assert.match(dialogSource, /onGroupBatch=\{kind === '插件' \? undefined/);
  assert.match(dialogSource, /ProjectMcpTestAction/);
  assert.match(dialogSource, /ProjectPromptPanel/);
  assert.doesNotMatch(dialogSource, /PurposeGrouping|miro-purpose-groups|所有项目（只读）|请先在侧栏选中目标项目/);
});
