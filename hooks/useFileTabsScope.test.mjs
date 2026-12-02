import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createContext, Script } from "node:vm";
import ts from "typescript";

const compile = (file) => new Script(`(function(exports, require) {${ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText}\n})`);
const hook = compile("./useFileTabsScope.ts");
const choice = compile("./useStoredChoice.ts");
const KEY = "pi-web:file-tabs-scope";
function fixture({ saved = null, blocked = false, server = false } = {}) {
  const stored = new Map(saved ? [[KEY, saved]] : []);
  const events = new Map();
  let unsubscribe;
  let notifications = 0;
  const context = createContext(server ? {} : { window: {
    localStorage: {
      getItem(key) { if (blocked) throw Error("blocked"); return stored.get(key) ?? null; },
      setItem(key, value) { if (blocked) throw Error("blocked"); stored.set(key, value); },
    },
    addEventListener(type, listener) { events.set(type, listener); },
    removeEventListener(type) { events.delete(type); },
  } });
  const react = { useSyncExternalStore(subscribe, snapshot, ssr) {
    if (server) return ssr();
    unsubscribe ??= subscribe(() => notifications++);
    return snapshot();
  } };
  function run(script) {
    const exports = {};
    script.runInContext(context)(exports, (id) => id === "react" ? react : run(choice));
    return exports;
  }
  return { ...run(hook), stored, events, get notifications() { return notifications; }, unmount() { unsubscribe?.(); unsubscribe = null; } };
}

test("scope defaults to project; only an exact session value opts in", () => {
  const f = fixture();
  for (const value of [null, "", "project", "Session", "unknown"]) assert.equal(f.parseFileTabsScope(value), "project");
  assert.equal(f.parseFileTabsScope("session"), "session");
  assert.equal(f.FILE_TABS_SCOPE_STORAGE_KEY, KEY);
});
test("SSR uses project without browser APIs", () => {
  assert.equal(fixture({ server: true }).useFileTabsScope(), "project");
});
test("restores, saves and announces browser preference without duplicate notifications", () => {
  const f = fixture({ saved: "session" });
  assert.equal(f.useFileTabsScope(), "session");
  f.setFileTabsScope("project");
  f.setFileTabsScope("project");
  assert.equal(f.stored.get(KEY), "project");
  assert.equal(f.notifications, 1);
});
test("follows other tabs and storage clear, ignoring unrelated preferences", () => {
  const f = fixture();
  f.useFileTabsScope();
  f.stored.set(KEY, "session");
  f.events.get("storage")({ key: "other" });
  assert.equal(f.useFileTabsScope(), "project");
  f.events.get("storage")({ key: KEY });
  assert.equal(f.useFileTabsScope(), "session");
  f.stored.clear();
  f.events.get("storage")({ key: null });
  assert.equal(f.useFileTabsScope(), "project");
});
test("blocked storage still keeps choice after consumers remount", () => {
  const f = fixture({ blocked: true });
  assert.equal(f.useFileTabsScope(), "project");
  f.setFileTabsScope("session");
  f.unmount();
  assert.equal(f.useFileTabsScope(), "session");
});
