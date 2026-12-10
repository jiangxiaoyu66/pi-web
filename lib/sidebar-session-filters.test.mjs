import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { DEFAULT_SESSION_FILTERS, isRunningSnapshot, loadSessionFilters, makeSessionFilter, saveSessionFilters, sessionFilterAvailability } = await jiti.import("./sidebar-session-filters.ts");
const { buildArchiveRows, buildSessionTree, locateSessionRow, makeSessionSearchFilter } = await jiti.import("./session-tree.ts");
const { listSessionFamilies } = await jiti.import("./session-family.ts");

const local = (day, hour = 0) => new Date(2026, 2, day, hour);
const today = local(9).getTime();
const iso = (day, hour = 0) => local(day, hour).toISOString();

for (const [label, filter, modified, expected] of [
  ["today starts at local midnight", "today", iso(9), true],
  ["yesterday's last millisecond is not today", "today", new Date(today - 1).toISOString(), false],
  ["today ends before tomorrow's midnight", "today", iso(10), false],
  ["the third local day is included", "last3Days", iso(7), true],
  ["yesterday is included in the three-day window", "last3Days", iso(8, 23), true],
  ["today is included in the three-day window", "last3Days", iso(9, 23), true],
  ["the fourth local day is excluded", "last3Days", new Date(local(7).getTime() - 1).toISOString(), false],
  ["tomorrow is outside the three-day window", "last3Days", iso(10), false],
  ["invalid timestamps do not match a date window", "today", "invalid", false],
]) {
  test(label, () => assert.equal(makeSessionFilter({ time: filter, run: "all" }, today)(modified, false), expected));
}

for (const [run, day, running, expected] of [
  ["running", 9, true, true],
  ["running", 9, false, false],
  ["running", 8, true, false],
  ["ended", 9, false, true],
  ["ended", 9, true, false],
  ["ended", 8, false, false],
]) {
  test(`today AND ${run}: day ${day}, running=${running}`, () => {
    assert.equal(makeSessionFilter({ time: "today", run }, today)(iso(day), running), expected);
  });
}

test("all dates accepts an unknown timestamp for a status-only match", () => {
  assert.equal(makeSessionFilter({ time: "all", run: "ended" }, today)("invalid", false), true);
});

for (const raw of [null, "{", "null", "42", "[]", '{"time":"week","run":"completed"}']) {
  test(`defaults for invalid or missing preference ${raw}`, () => {
    assert.deepEqual(loadSessionFilters({ getItem: () => raw }), DEFAULT_SESSION_FILTERS);
  });
}

test("a valid preference survives an invalid sibling", () => {
  assert.deepEqual(loadSessionFilters({ getItem: () => '{"time":"last3Days","run":true}' }), { time: "last3Days", run: "all" });
});

test("blocked browser storage does not prevent filtering", () => {
  const blocked = () => { throw new Error("Storage unavailable"); };
  const storage = { getItem: blocked, setItem: blocked, removeItem: blocked };
  assert.deepEqual(loadSessionFilters(storage), DEFAULT_SESSION_FILTERS);
  assert.doesNotThrow(() => saveSessionFilters({ time: "today", run: "running" }, storage));
  assert.doesNotThrow(() => saveSessionFilters(DEFAULT_SESSION_FILTERS, storage));
});

test("clearing both choices removes the stored preference and restores the unfiltered matcher", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const filters = { time: "last3Days", run: "ended" };
  saveSessionFilters(filters, storage);
  assert.deepEqual(loadSessionFilters(storage), filters);

  saveSessionFilters(DEFAULT_SESSION_FILTERS, storage);
  assert.equal(values.size, 0);
  assert.equal(makeSessionFilter(loadSessionFilters(storage), today), undefined);
});

function session(id, day, project = "/work/sample", relation) {
  return { id, cwd: project, path: `${project}/${id}.jsonl`, created: iso(day), modified: iso(day), relation };
}

function catalog(overrides = {}) {
  const project = "/work/sample";
  return {
    sessions: [
      session("pinned", 8),
      session("active", 6),
      session("child", 9, project, { kind: "subagent", parentSessionId: "active", status: "completed" }),
      session("older", 6, "/work/other"),
      session("archived", 7),
    ],
    uiState: { version: 1, revision: 0, projects: {}, sessions: { pinned: { pinnedAt: 1 }, archived: { archivedAt: today } } },
    runningIds: new Set(["child"]),
    awaitingIds: new Set(["child"]),
    unreadIds: new Set(["older"]),
    selectedSessionId: "older",
    currentProject: { root: project, key: project },
    groupExpansion: { "/work/other": true },
    moreShown: {},
    pinnedCollapsed: false,
    ...overrides,
  };
}

const sessionRows = (rows) => rows.filter(({ kind }) => kind === "session");
const sessionIds = (rows) => sessionRows(rows).map(({ family }) => family.root.id);

test("the project list keeps awaiting-input families in Running and ignores stale completion labels", () => {
  const input = catalog({ matchesFilter: makeSessionFilter({ time: "today", run: "running" }, today) });
  const { rows } = buildSessionTree(input);
  assert.deepEqual(sessionIds(rows), ["active"]);
  assert.equal(sessionRows(rows)[0].status.awaiting, true);
  assert.equal(locateSessionRow(input, "older"), null);
});

for (const [name, time, run, expected] of [
  ["running", "all", "running", true],
  ["ended", "all", "ended", false],
  ["today", "today", "all", true],
  ["today and running", "today", "running", true],
]) {
  test(`a main search hit and its waiting family row agree for ${name}`, () => {
    const matchesFilter = makeSessionFilter({ time, run }, today);
    const input = catalog({ matchesFilter });
    const filterHit = makeSessionSearchFilter(matchesFilter, listSessionFamilies(input.sessions), input.sessions, input.runningIds);
    const root = input.sessions.find(({ id }) => id === "active");
    const listed = sessionIds(buildSessionTree(input).rows).includes(root.id);
    assert.equal(listed, expected);
    assert.equal(filterHit(root), listed);
  });
}

test("a side-chat hit does not inherit another family member's run or activity", () => {
  const side = session("side", 8, "/work/sample", { kind: "side", parentSessionId: "active" });
  const input = catalog();
  input.sessions.push(side);
  const families = listSessionFamilies(input.sessions);
  const filter = (time, run) => makeSessionSearchFilter(makeSessionFilter({ time, run }, today), families, input.sessions, input.runningIds);
  assert.equal(filter("all", "running")(side), false);
  assert.equal(filter("today", "all")(side), false);
  assert.equal(filter("last3Days", "ended")(side), true);
});

for (const [label, time, run, catalogReady, catalogFailed, running, expected] of [
  ["unfiltered views keep their existing behavior", "all", "all", false, true, "unavailable", "ready"],
  ["date filtering waits for real activity times", "today", "all", false, false, "ready", "loading"],
  ["status filtering waits for full family relations", "all", "running", false, false, "ready", "loading"],
  ["a failed catalog cannot supply activity or family relations", "today", "ended", false, true, "ready", "unavailable"],
  ["a date-only filter does not need a running snapshot", "today", "all", true, false, "unavailable", "ready"],
  ["Ended waits for the first running snapshot", "all", "ended", true, false, "loading", "loading"],
  ["Running waits for the first running snapshot", "all", "running", true, false, "loading", "loading"],
  ["a failed initial poll must not be treated as idle", "all", "ended", true, false, "unavailable", "unavailable"],
  ["a confirmed snapshot enables filtering", "all", "ended", true, false, "ready", "ready"],
]) {
  test(label, () => assert.equal(sessionFilterAvailability({ time, run }, catalogReady, catalogFailed, running), expected));
}

test("an empty running snapshot is valid, but missing or malformed ids are not", () => {
  assert.equal(isRunningSnapshot([]), true);
  assert.equal(isRunningSnapshot(undefined), false);
  assert.equal(isRunningSnapshot([null]), false);
});

test("recent mode filters pinned and normal rows without changing project or archive metadata", () => {
  const input = catalog({ listMode: "recent", recent: { today, collapsed: new Set() } });
  const full = buildSessionTree(input);
  const filtered = buildSessionTree({ ...input, matchesFilter: makeSessionFilter({ time: "last3Days", run: "ended" }, today) });
  assert.deepEqual(sessionIds(filtered.rows), ["pinned"]);
  assert.deepEqual({ ...filtered, rows: [] }, { ...full, rows: [] });
});

test("recent mode keeps matching folded sections without showing filtered-out pins", () => {
  const input = catalog({
    listMode: "recent", recent: { today, collapsed: new Set(["today"]) },
    matchesFilter: makeSessionFilter({ time: "today", run: "running" }, today),
  });
  const { rows } = buildSessionTree(input);
  assert.deepEqual(rows.filter(({ kind }) => kind.endsWith("-header")).map(({ key, count }) => [key, count]), [["recent:today", 1]]);
  assert.deepEqual(sessionIds(rows), []);
});

test("archive filtering uses activity rather than archivedAt", () => {
  const input = catalog();
  const match = (time) => makeSessionFilter({ time, run: "ended" }, today);
  assert.deepEqual(sessionIds(buildArchiveRows({ ...input, matchesFilter: match("today") })), []);
  assert.deepEqual(sessionIds(buildArchiveRows({ ...input, matchesFilter: match("last3Days") })), ["archived"]);
});

test("filtering precedes the pinned row limit so older matches are not lost", () => {
  const sessions = [...Array.from({ length: 10 }, (_, i) => session(`recent-${i}`, 9)), session("older-pin", 7)];
  const sessionsState = Object.fromEntries(sessions.map(({ id }, index) => [id, { pinnedAt: sessions.length - index }]));
  const runningIds = new Set(sessions.slice(0, -1).map(({ id }) => id));
  const input = catalog({
    sessions, runningIds,
    uiState: { version: 1, revision: 0, projects: {}, sessions: sessionsState },
    matchesFilter: makeSessionFilter({ time: "all", run: "ended" }, today),
  });
  assert.deepEqual(sessionIds(buildSessionTree(input).rows), ["older-pin"]);
});
