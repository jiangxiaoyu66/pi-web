import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { createElement, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import Scheduler from "scheduler";
import { getSessionFamily } from "../lib/session-family.ts";
import { restoreSideTabs, sideTabsKey } from "./side-tab-state.ts";
import { newTerminalTab } from "./terminal-tab-state.ts";
import { panelTabAfterClosing } from "../lib/panel-tab-order.ts";
import { fileWorkspaceKey, promoteDraftFileWorkspace, switchFileWorkspace, saveParkedFileViewerState, retargetFileTabs, dropDeletedFileTabs } from "./file-tab-state.ts";

const source = readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8");
const start = source.indexOf("  // File ownership follows the committed main chat");
const end = source.indexOf("  // The bar above a fresh composer.", start);
assert.ok(start >= 0 && end > start);
const effect = stripTypeScriptTypes(source.slice(start, end));
function readFunction(name, nextMarker, prefix = "  const ") {
  const start = source.indexOf(`${prefix}${name}`);
  const end = source.indexOf(nextMarker, start);
  assert.ok(start >= 0 && end > start);
  return new vm.Script(`{ ${stripTypeScriptTypes(source.slice(start, end))}\n${name} }`);
}
const openTerminal = readFunction("handleOpenTerminal", "  // Subagent work opens");
const terminalClosed = readFunction("handleTerminalClosed", "  const closeFiles =");
const tab = (name = "same.ts", scrollTop = 100) => ({ id: `file:/repo/${name}`, filePath: `/repo/${name}`, label: name, viewerRevision: 0, viewerState: { displayMode: "source", scrollTop, scrollLeft: 0 } });
function fixture(scope = "project") {
  const c = vm.createContext({
    fileWorkspaceKey, switchFileWorkspace,
    fileTabsScope: scope, selectedSession: { id: "a", cwd: "/repo" }, activeCwd: "/repo",
    newSessionDraftKey: null, effectiveNewSessionCwd: null,
    fileWorkspaceKeyRef: { current: null }, fileWorkspaceOwnerRef: { current: null },
    fileProjectChangedRef: { current: false }, activeProjectKeyRef: { current: "/repo" },
    fileWorkspaceStatesRef: { current: new Map() }, fileWorkspaceGenerationRef: { current: 0 },
    rememberedFileTabIdRef: { current: null }, rememberedFilePanelOpenRef: { current: false },
    fileTabs: [], activeFileTabId: null, rightPanelOpen: false,
    terminalTabs: [], agentTabs: [], isMobile: false, newTerminalTab, panelTabAfterClosing,
    get panelStripIds() { return [...this.fileTabs.map((tab) => tab.id), ...this.terminalTabs.map((tab) => tab.id)]; },
    setKeptFileTabIds(value) { c.keptFileTabIds = value; },
    activeAgentTab: null, get sideTabOwner() { return this.selectedSession?.id ?? null; }, sideTabOwnerRef: { current: null },
    workspaceKeyOf: (s) => s.projectKey ?? s.cwd,
    useLayoutEffect(fn) { fn(); },
    useCallback(fn) { return fn; },
    setFileWorkspaceGeneration(value) { c.generation = value; },
    setFileTabs(value) { c.fileTabs = value; },
    setTerminalTabs(update) { c.terminalTabs = update(c.terminalTabs); },
    setActiveFileTabId(value) { c.activeFileTabId = typeof value === "function" ? value(c.activeFileTabId) : value; },
    setRightPanelOpen(value) { c.rightPanelOpen = value; },
  });
  const run = () => vm.runInContext(`{ ${effect} }`, c);
  run();
  return {
    c, run,
    open(file = tab()) { c.fileTabs = [file]; c.activeFileTabId = file.id; c.rightPanelOpen = true; run(); },
    select(id, cwd = "/repo") {
      c.fileProjectChangedRef.current = c.activeProjectKeyRef.current !== cwd;
      c.activeProjectKeyRef.current = c.activeCwd = cwd;
      c.selectedSession = { id, cwd };
      run();
    },
  };
}

test("default project scope keeps files across same-project sessions and normalized identity", () => {
  const f = fixture(); f.open();
  f.select("b");
  assert.equal(f.c.fileTabs[0].label, "same.ts");
  f.c.activeProjectKeyRef.current = "normalized-repo";
  f.run();
  assert.equal(f.c.fileTabs[0].viewerState.scrollTop, 100);
});
test("session scope restores each session's own tabs and late same-path viewer state", () => {
  const f = fixture("session"); f.open();
  const generationA = f.c.fileWorkspaceGenerationRef.current;
  f.select("b");
  assert.equal(f.c.fileTabs.length, 0);
  f.open(tab("same.ts", 800));
  saveParkedFileViewerState(f.c.fileWorkspaceStatesRef.current, generationA, tab().id, 0, { displayMode: "preview", scrollTop: 432, scrollLeft: 0 });
  f.select("a");
  assert.equal(f.c.fileTabs[0].viewerState.scrollTop, 432);
  assert.equal(f.c.fileTabs[0].viewerState.displayMode, "preview");
  f.select("b");
  assert.equal(f.c.fileTabs[0].viewerState.scrollTop, 800);
});
test("React commits retain the active file within a session family and restore it after leaving", (t) => {
  // Render both production effects from the same snapshot. Independent VM
  // calls with synchronous setters cannot exercise React's effect ordering.
  const sideStart = source.indexOf("  const activeAgentTab = agentTabs.find(");
  const sideEnd = source.indexOf("  // sessionStorage is empty during SSR.", sideStart);
  assert.ok(sideStart >= 0 && sideEnd > sideStart);
  const effects = new vm.Script(`{ ${stripTypeScriptTypes(source.slice(sideStart, sideEnd))}\n${effect} }`);
  const doc = new EventTarget();
  globalThis.window = doc.defaultView = { document: doc, HTMLIFrameElement: class {} };
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", ownerDocument: doc }));
  t.after(async () => {
    root.unmount();
    // flushSync commits immediately, but React can still read window in its
    // queued passive-effect callbacks. Keep the DOM until those tasks finish.
    await new Promise((resolve) => Scheduler.unstable_scheduleCallback(Scheduler.unstable_IdlePriority, () => resolve()));
    delete globalThis.window;
  });
  const sessionCatalog = [
    { id: "a" }, { id: "b" },
    { id: "side", relation: { kind: "side", parentSessionId: "a" } },
    { id: "child", relation: { kind: "subagent", parentSessionId: "a" } },
  ].map(session => ({ ...session, cwd: "/repo", modified: "2026-01-01" }));
  let snapshot;
  function Panel({ id }) {
    const [fileTabs, setFileTabs] = useState([]);
    const [activeFileTabId, setActiveFileTabId] = useState(null);
    const [rightPanelOpen, setRightPanelOpen] = useState(false);
    const [fileWorkspaceGeneration, setFileWorkspaceGeneration] = useState(0);
    const [agentTabs, setAgentTabs] = useState([]);
    const ctx = {
      fileTabs, setFileTabs, activeFileTabId, setActiveFileTabId, rightPanelOpen, setRightPanelOpen,
      setKeptFileTabIds() {}, LONG_LIVED_UI_TAB_PREFIX: "extension:",
      fileWorkspaceGeneration, setFileWorkspaceGeneration, agentTabs, setAgentTabs, useLayoutEffect, useEffect,
      fileWorkspaceStatesRef: useRef(new Map()), fileWorkspaceGenerationRef: useRef(0),
      rememberedFileTabIdRef: useRef(null), rememberedFilePanelOpenRef: useRef(false),
      fileWorkspaceOwnerRef: useRef(null), fileWorkspaceKeyRef: useRef(null), fileProjectChangedRef: useRef(false),
      sideTabOwnerRef: useRef(null), sideTabsReadyRef: useRef(false), sideTabsSavedOnWorkspaceSwitchRef: useRef(false),
      activeProjectKeyRef: useRef("/repo"), selectedSession: sessionCatalog.find(s => s.id === id), activeSessionFamily: getSessionFamily(sessionCatalog, id),
      fileTabsScope: "session", fileWorkspaceKey, switchFileWorkspace, newSessionDraftKey: null,
      effectiveNewSessionCwd: null, activeCwd: "/repo", terminalTabs: [], catalogLoaded: true, initialSessionRestored: true,
      restoreSideTabs, sideTabsKey, sessionCatalog, rememberSideTabs() {}, window: { sessionStorage: { getItem: () => null } },
    };
    effects.runInNewContext(ctx);
    snapshot = ctx;
    return null;
  }
  const select = (id) => flushSync(() => root.render(createElement(Panel, { id })));
  select("a");
  const a = tab("a.txt");
  flushSync(() => { snapshot.setFileTabs([a]); snapshot.setActiveFileTabId(a.id); snapshot.setRightPanelOpen(true); });
  const generation = snapshot.fileWorkspaceGeneration;
  for (const id of ["side", "a", "child", "a"]) {
    select(id);
    assert.equal(snapshot.fileTabs.length, 1, `file count in ${id}`);
    assert.equal(snapshot.activeFileTabId, a.id);
    assert.deepEqual(snapshot.fileTabs[0].viewerState, a.viewerState);
    assert.equal(snapshot.rightPanelOpen, true);
    assert.equal(snapshot.fileWorkspaceGeneration, generation, "the live viewer stays mounted");
  }
  for (const visible of [true, false]) {
    select("b");
    assert.equal(snapshot.fileTabs.length, 0);
    select("a");
    assert.equal(snapshot.fileTabs[0].id, a.id);
    assert.equal(snapshot.activeFileTabId, a.id);
    assert.equal(snapshot.rightPanelOpen, visible);
    flushSync(() => snapshot.setRightPanelOpen(false));
  }
});

test("mode round trips preserve separate project and session sets", () => {
  const f = fixture(); f.open(tab("project.ts"));
  f.c.fileTabsScope = "session"; f.run();
  assert.equal(f.c.fileTabs.length, 0);
  f.open(tab("session.ts"));
  f.c.fileTabsScope = "project"; f.run();
  assert.equal(f.c.fileTabs[0].label, "project.ts");
  f.c.fileTabsScope = "session"; f.run();
  assert.equal(f.c.fileTabs[0].label, "session.ts");
});
test("only real project navigation displaces an active agent, never a terminal", () => {
  for (const active of ["agent:child", "terminal:one"]) {
    const f = fixture("session"); f.open(); f.c.activeFileTabId = active;
    f.select("b");
    assert.equal(f.c.activeFileTabId, active);
    f.c.activeProjectKeyRef.current = "/other";
    f.c.fileProjectChangedRef.current = true;
    f.c.selectedSession = { id: "other", cwd: "/other" }; f.run();
    assert.equal(f.c.activeFileTabId, active.startsWith("terminal:") ? active : null);
  }
});
for (const scope of ["project", "session"]) {
  for (const revisit of [false, true]) {
    test(`${scope} scope restores the selected file when closing a terminal${revisit ? " after parking it again" : ""}`, () => {
      const f = fixture(scope);
      const first = tab("first.ts");
      f.open(first);
      f.c.fileTabs = [first, tab("second.ts")];
      f.run();
      const cwdB = scope === "project" ? "/other" : "/repo";
      f.select("b", cwdB);
      openTerminal.runInContext(f.c)(cwdB);
      f.run();
      const terminal = f.c.terminalTabs[0];
      f.select("a");
      assert.equal(f.c.activeFileTabId, terminal.id);
      assert.equal(f.c.rightPanelOpen, true);
      assert.equal(f.c.fileTabs.length, 2);
      if (revisit) {
        f.select("b", cwdB);
        f.select("a");
        assert.equal(f.c.activeFileTabId, terminal.id);
      }

      terminalClosed.runInContext(f.c)(terminal);

      assert.equal(f.c.activeFileTabId, first.id);
      assert.equal(f.c.rightPanelOpen, true);
    });
  }
}

for (const scope of ["project", "session"]) {
  for (const open of [true, false]) {
    test(`${scope} scope restores an initially ${open ? "open" : "collapsed"} file panel after closing the terminal elsewhere`, () => {
      const f = fixture(scope);
      const file = tab("a.ts");
      f.open(file);
      f.c.setRightPanelOpen(open);
      f.run();
      const cwdB = scope === "project" ? "/other" : "/repo";
      f.select("b", cwdB);
      openTerminal.runInContext(f.c)(cwdB);
      f.run();
      const terminal = f.c.terminalTabs[0];

      f.select("a");
      assert.equal(f.c.activeFileTabId, terminal.id);
      assert.equal(f.c.rightPanelOpen, true);
      f.select("b", cwdB);
      assert.equal(f.c.fileTabs.length, 0);
      terminalClosed.runInContext(f.c)(terminal);
      f.run();
      f.select("a");

      assert.equal(f.c.activeFileTabId, file.id);
      assert.equal(f.c.rightPanelOpen, open);
    });
  }
}

test("closing the terminal over a collapsed file panel keeps it collapsed", () => {
  const f = fixture();
  const file = tab();
  f.open(file);
  f.c.setRightPanelOpen(false);
  f.run();
  openTerminal.runInContext(f.c)("/repo");
  f.run();

  terminalClosed.runInContext(f.c)(f.c.terminalTabs[0]);

  assert.equal(f.c.activeFileTabId, file.id);
  assert.equal(f.c.rightPanelOpen, false);
});

test("leaving an active side chat restores the destination file and its own visibility", () => {
  for (const open of [true, false]) {
    const f = fixture("session"); f.open(tab("a.ts")); f.c.rightPanelOpen = open;
    f.select("b"); f.open(tab("b.ts"));
    f.c.activeAgentTab = { sessionId: "side-b", side: true };
    f.c.activeFileTabId = "agent:side-b";
    f.c.sideTabOwnerRef.current = "b";
    f.select("a");
    assert.equal(f.c.activeFileTabId, "file:/repo/a.ts");
    assert.equal(f.c.rightPanelOpen, open);
  }
});

test("draft promotion retains live files without bumping viewer generation", () => {
  const f = fixture("session");
  f.c.selectedSession = null; f.c.newSessionDraftKey = "new:one:/repo"; f.c.effectiveNewSessionCwd = "/repo"; f.run();
  f.open(tab("draft.ts"));
  const generation = f.c.fileWorkspaceGenerationRef.current;
  f.c.fileWorkspaceKeyRef.current = promoteDraftFileWorkspace(f.c.fileWorkspaceStatesRef.current, f.c.fileWorkspaceKeyRef.current, f.c.newSessionDraftKey, "created");
  f.c.selectedSession = { id: "created", cwd: "/repo" }; f.c.newSessionDraftKey = null; f.run();
  assert.equal(f.c.fileTabs[0].label, "draft.ts");
  assert.equal(f.c.fileWorkspaceGenerationRef.current, generation);
});
test("a first send completing after navigation promotes only its parked draft", () => {
  const f = fixture("session");
  f.c.selectedSession = null; f.c.newSessionDraftKey = "new:late:/repo"; f.c.effectiveNewSessionCwd = "/repo"; f.run();
  f.open(tab("late.ts")); f.select("b"); f.open(tab("b.ts"));
  f.c.fileWorkspaceKeyRef.current = promoteDraftFileWorkspace(f.c.fileWorkspaceStatesRef.current, f.c.fileWorkspaceKeyRef.current, "new:late:/repo", "late-created");
  assert.equal(f.c.fileTabs[0].label, "b.ts");
  f.select("late-created");
  assert.equal(f.c.fileTabs[0].label, "late.ts");
});
test("new composers, forks, deleted-session fallback and project changes never inherit session files", () => {
  const f = fixture("session"); f.open();
  f.c.selectedSession = null; f.c.newSessionDraftKey = "new:fresh:/repo"; f.c.effectiveNewSessionCwd = "/repo"; f.run();
  assert.equal(f.c.fileTabs.length, 0);
  f.open(tab("fresh.ts")); f.select("fork-id");
  assert.equal(f.c.fileTabs.length, 0);
  f.select("a"); assert.equal(f.c.fileTabs[0].label, "same.ts");
  f.c.selectedSession = null; f.c.newSessionDraftKey = "new:delete-fallback:/repo"; f.run();
  assert.equal(f.c.fileTabs.length, 0);
});
test("rename/delete applies to parked files in both namespaces", () => {
  const f = fixture(); f.open();
  f.c.fileTabsScope = "session"; f.run(); f.open(); f.select("b");
  const states = f.c.fileWorkspaceStatesRef.current;
  for (const [key, state] of states) states.set(key, { ...state, tabs: retargetFileTabs(state.tabs, "/repo/same.ts", "/repo/renamed.ts") });
  assert.equal(states.size, 2);
  for (const state of states.values()) assert.equal(state.tabs[0].label, "renamed.ts");
  for (const [key, state] of states) states.set(key, { ...state, tabs: dropDeletedFileTabs(state.tabs, "/repo/renamed.ts") });
  for (const state of states.values()) assert.equal(state.tabs.length, 0);
});
test("scope keys cannot collide between modes, projects, sessions or drafts", () => {
  const keys = [fileWorkspaceKey("project", "x", null, null), fileWorkspaceKey("session", "x", "x", null), fileWorkspaceKey("session", "x", null, "x")];
  assert.equal(new Set(keys).size, 3);
  assert.equal(fileWorkspaceKey("session", "x", null, null), null);
});
