import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Script } from "node:vm";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("./PromptOptimizeSettings.tsx", import.meta.url), "utf8");
const script = new Script(ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText);
const initial = { instruction: "Improve clarity without changing intent.", model: null };

function fixture({ loadFailure = false, modelsFailure = false } = {}) {
  const slots = [], requests = [], effects = [];
  let cursor = 0, tree, failSave = false, releaseSave;
  const exports = {};
  const react = {
    useState(value) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = value;
      return [slots[index], (next) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
    },
    useRef(value) { const index = cursor++; return slots[index] ??= { current: value }; },
    useEffect(fn, deps) {
      const index = cursor++;
      if (!slots[index] || deps.some((value, i) => value !== slots[index][i])) effects.push(fn);
      slots[index] = deps;
    },
  };
  script.runInNewContext({ exports, setTimeout, clearTimeout, AbortController,
    fetch: async (url, init) => {
      requests.push({ url, ...init });
      if (init.method === "PUT") {
        await new Promise((resolve) => { releaseSave = resolve; });
        if (failSave) throw new Error("Network unavailable");
        return { ok: true, json: async () => JSON.parse(init.body) };
      }
      if (url === "/api/models") {
        if (modelsFailure) throw new Error("Models unavailable");
        return { ok: true, json: async () => ({ modelList: [{ provider: "sample", modelId: "model-a", name: "Model A" }] }) };
      }
      if (loadFailure) throw new Error("Settings unavailable");
      return { ok: true, json: async () => initial };
    },
    require(id) {
      if (id === "react") return react;
      if (id === "react/jsx-runtime") return require(id);
      if (id.includes("useI18n")) return { useI18n: () => ({ t: (key) => key }) };
      if (id.includes("fetch-json")) return { readJsonOrThrow: (response) => response.json() };
      if (id === "./ModelSelector") return { ModelSelector: "ModelSelector" };
      if (id === "./SettingsUi") return { ConfigButton: "ConfigButton" };
      if (id.endsWith(".css")) return {};
      throw new Error(`Unexpected import: ${id}`);
    },
  });
  function render() {
    cursor = 0;
    tree = exports.PromptOptimizeSettings();
    effects.splice(0).forEach((effect) => effect());
    return tree;
  }
  function nodes() {
    const result = [];
    function visit(node) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) return node.forEach(visit);
      result.push(node);
      visit(node.props?.children);
    }
    visit(tree);
    return result;
  }
  const find = (type) => nodes().find((node) => node.type === type);
  const saveButton = () => nodes().find((node) => node.type === "ConfigButton" && /settings\.(save|saving)$/.test(node.props.children));
  const settle = async () => { await new Promise((resolve) => setImmediate(resolve)); render(); };
  render();
  return { render, settle, find, nodes, saveButton, requests,
    failSave(value) { failSave = value; }, releaseSave() { releaseSave(); },
    edit(instruction) { find("textarea").props.onChange({ target: { value: instruction } }); render(); },
  };
}

test("loads the server instruction and follows the session model without writing defaults", async () => {
  const ui = fixture();
  assert.equal(ui.find("textarea"), undefined);
  await ui.settle();
  assert.equal(ui.find("textarea").props.value, initial.instruction);
  assert.equal(ui.find("ModelSelector").props.value, null);
  assert.equal(ui.find("ModelSelector").props.onSetDefault, undefined);
  assert.equal(ui.saveButton().props.disabled, true);
  assert.equal(ui.requests.length, 2);
});

test("saves exact instruction and fixed model, locks concurrent writes, then clears to follow session", async () => {
  const ui = fixture(); await ui.settle();
  ui.edit(" Keep whitespace. ");
  ui.find("ModelSelector").props.onChange("sample", "model-a"); ui.render();
  const onClick = ui.saveButton().props.onClick;
  onClick(); onClick(); ui.render();
  assert.equal(ui.find("textarea").props.readOnly, true);
  assert.equal(ui.saveButton().props.disabled, true);
  assert.equal(ui.requests.filter((request) => request.method === "PUT").length, 1);
  assert.deepEqual(JSON.parse(ui.requests.at(-1).body), { instruction: " Keep whitespace. ", model: { provider: "sample", modelId: "model-a" } });
  ui.releaseSave(); await ui.settle();
  assert.ok(ui.nodes().some((node) => node.props?.children === "promptOptimize.settings.saved"));
  ui.find("ModelSelector").props.onClear(); ui.render();
  ui.saveButton().props.onClick(); ui.releaseSave(); await ui.settle();
  assert.equal(JSON.parse(ui.requests.at(-1).body).model, null);
  assert.ok(ui.requests.every((request) => ["/api/models", "/api/prompt-optimize/settings"].includes(request.url)));
});

test("save failure is visible and preserves an editable draft for retry", async () => {
  const ui = fixture(); await ui.settle(); ui.edit("Preserve this draft.");
  ui.failSave(true); ui.saveButton().props.onClick(); ui.releaseSave(); await ui.settle();
  assert.equal(ui.find("textarea").props.value, "Preserve this draft.");
  assert.equal(ui.find("textarea").props.readOnly, false);
  assert.equal(ui.saveButton().props.disabled, false);
  assert.ok(ui.nodes().some((node) => node.props?.role === "alert" && node.props.children === "promptOptimize.settings.saveFailed"));
  ui.failSave(false); ui.saveButton().props.onClick(); ui.releaseSave(); await ui.settle();
  assert.equal(ui.saveButton().props.disabled, true);
});

test("load failure blocks blank overwrites and model failure does not block instruction saves", async () => {
  const failed = fixture({ loadFailure: true }); await failed.settle();
  assert.equal(failed.find("textarea"), undefined);
  assert.ok(failed.nodes().some((node) => node.props?.children === "promptOptimize.settings.loadFailed"));
  const ui = fixture({ modelsFailure: true }); await ui.settle();
  assert.equal(ui.find("ModelSelector").props.disabled, true);
  ui.edit("Updated instruction."); assert.equal(ui.saveButton().props.disabled, false);
  assert.ok(ui.nodes().some((node) => node.props?.children === "promptOptimize.settings.modelsFailed"));
});

test("General integrates the isolated section and styles stay scoped with a mobile text size", () => {
  const panel = readFileSync(new URL("./SettingsPanel.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../app/prompt-optimize.css", import.meta.url), "utf8");
  assert.match(panel, /<PromptOptimizeSettings \/>/);
  assert.match(source, /import "@\/app\/prompt-optimize\.css"/);
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.match(css, /font-size: 16px/);
  assert.ok(css.split("\n").filter((line) => line.endsWith("{" ) && !line.startsWith("@media")).every((line) => line.trim().startsWith(".prompt-optimize-settings")));
});
