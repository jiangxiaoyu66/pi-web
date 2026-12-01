import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { ConfigSidebarGroupLabel, ConfigSidebarGroupStatus, ConfigSidebarGroupSwitch } = await jiti.import("./SettingsUi.tsx");

function renderSwitch(enabled, total) {
  return renderToStaticMarkup(React.createElement(ConfigSidebarGroupLabel, {
    aside: React.createElement(ConfigSidebarGroupSwitch, {
      enabled,
      total,
      label: "Switch the group",
      onChange() {},
    }),
  }, "global"));
}

test("a group switch distinguishes all, partial and no enabled rows", () => {
  assert.match(renderSwitch(3, 3), /aria-checked="true"/);
  assert.match(renderSwitch(2, 3), /aria-checked="mixed"/);
  assert.match(renderSwitch(0, 3), /aria-checked="false"/);
  assert.match(renderSwitch(2, 3), /<span class="config-sidebar-group-count">2\/3<\/span>/);
});

test("the group switch shares the heading row and uses the regular switch", () => {
  const html = renderSwitch(1, 2);
  assert.match(html, /^<div class="config-sidebar-group-label"><span class="config-sidebar-group-label-text">global<\/span><span class="config-sidebar-group-switch">/);
  assert.match(html, /class="config-switch"/);
  assert.doesNotMatch(html, /class="config-switch is-small"/);
  assert.match(html, /aria-label="Switch the group"/);
});

test("read-only groups expose three states without interactive controls", () => {
  for (const [enabled, total, state] of [[0, 3, 'false'], [2, 3, 'mixed'], [3, 3, 'true'], [0, 0, 'false']]) {
    const html = renderToStaticMarkup(React.createElement(ConfigSidebarGroupSwitch, { enabled, total, label: 'Group' }));
    assert.match(html, new RegExp(`role="checkbox" aria-checked="${state}" aria-readonly="true"`));
    assert.doesNotMatch(html, /<button|tabindex=/i);
  }
});

test("group click targets, explicit checked overrides and loading stay unchanged", () => {
  for (const [enabled, checked, next] of [[2, undefined, true], [3, undefined, false], [3, false, true], [2, true, false]]) {
    let result;
    const element = ConfigSidebarGroupSwitch({ enabled, total: 3, checked, label: 'Group', onChange: value => { result = value; } });
    const button = element.props.children[1];
    button.props.onClick();
    assert.equal(result, next);
  }
  const element = ConfigSidebarGroupSwitch({ enabled: 2, total: 3, label: 'Group', loading: true, onChange() {} });
  assert.equal(element.props.children[1].props.disabled, true);
  assert.equal(element.props.children[1].props['aria-busy'], true);
});

test("group presentation gives read-only spans dimensions and mixed knobs a midpoint", () => {
  const css = readFileSync(new URL('../app/settings.css', import.meta.url), 'utf8');
  assert.match(css, /\.config-switch\[aria-readonly="true"\] \{[^}]*display: inline-block;[^}]*cursor: default;/);
  assert.match(css, /\.config-switch:is\(\[aria-checked="mixed"\], \[data-partial="true"\]\)::before \{[^}]*background: #f59e0b;/);
  assert.match(css, /\.config-switch:is\(\[aria-checked="mixed"\], \[data-partial="true"\]\) \.config-switch-knob \{[^}]*translateX\(5px\)/);
  assert.match(css, /\[aria-checked="true"\] \.config-switch-knob \{[^}]*translateX\(10px\)/);
});

test("a group's status shows only what the last switch left undone", () => {
  assert.equal(renderToStaticMarkup(React.createElement(ConfigSidebarGroupStatus, {})), "");
  const html = renderToStaticMarkup(React.createElement(ConfigSidebarGroupStatus, {
    note: "1 filtered package stayed on",
    error: "Could not change 1 of 2 packages",
  }));
  assert.match(html, /role="status" class="config-sidebar-group-note">1 filtered package stayed on/);
  assert.match(html, /role="alert" class="config-sidebar-group-error">Could not change 1 of 2 packages/);
});
