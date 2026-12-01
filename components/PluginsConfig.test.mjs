import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = (file) => readFile(new URL(file, import.meta.url), "utf8");

test("plugin groups organize both scopes without offering a group write", async () => {
  const plugins = await source("./PluginsConfig.tsx");
  const categories = await source("./McpCategoryList.tsx");
  assert.match(plugins, /PLUGIN_PACKAGE_SCOPES\s*\.map/);
  assert.match(plugins, /<PluginCategoryViews cwd=\{cwd\} rows=\{\[\.\.\.extensionRows, \.\.\.packageRows\]\}/);
  const views = await source('./PluginCategoryViews.tsx');
  assert.match(views, /role="tablist"/);
  assert.match(views, /view === 'source' \? source : <PurposePlugins/);
  assert.match(views, /plugins.managementDeprecated/);
  assert.match(views, /plugins.archiveReadonly/);
  assert.match(views, /entry.archived \? /);
  assert.doesNotMatch(views, /Config(SidebarGroup)?Switch|role="switch"/);
  assert.doesNotMatch(plugins, /ConfigSidebarGroupSwitch|setGroupPackages|PluginsBulkResponse/);
  assert.doesNotMatch(categories, /Config(SidebarGroup)?Switch|role="switch"/);
});

test("plugin detail retains a single global package switch; Skills and MCP keep theirs in group headings", async () => {
  const plugins = await source("./PluginsConfig.tsx");
  assert.match(plugins, /const readOnly = pkg.scope === "project"/);
  assert.match(plugins, /!readOnly && <ConfigDetailActions>[\s\S]*?<ConfigSwitch[\s\S]*?onAction\(pkg.disabled \? "enable" : "disable", pkg\)/);
  assert.match(plugins, /if \(pkg.scope !== "global"\) return/);
  for (const file of ["./SkillGroupTree.tsx", "./McpConfig.tsx"]) {
    assert.match(await source(file), /<ConfigSidebarGroupSwitch\b/);
  }
});
