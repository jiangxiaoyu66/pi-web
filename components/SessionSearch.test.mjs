import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { createJiti } from "jiti";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as hooks from "../hooks/__fixtures__/react-hook-shim.mjs";

const require = createRequire(import.meta.url);
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { translateMessage } = await jiti.import("@/lib/i18n/format");
const { enLocale } = await jiti.import("@/lib/i18n/messages/en");
const { makeSessionFilter, sessionFilterAvailability } = await jiti.import("@/lib/sidebar-session-filters");
const { makeSessionSearchFilter } = await jiti.import("@/lib/session-tree");
const { listSessionFamilies } = await jiti.import("@/lib/session-family");
const source = await readFile(new URL("./SessionSearch.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;

const now = new Date(2026, 2, 9).getTime();
const date = new Date(now).toISOString();
const session = { id: "sample", cwd: "/work/sample", created: date, modified: date, firstMessage: "Sample conversation" };

function searchFixture(filters, { searchFails = false } = {}) {
  const exports = {};
  const requests = [];
  const catalog = [session];
  let searchTimer;
  const fetch = async (url) => {
    requests.push(url);
    return new Response(JSON.stringify({ results: [{ session, before: "", match: "Example", after: "" }], truncated: false }), {
      status: searchFails ? 503 : 200,
    });
  };
  const locale = { locale: "en", t: (key, params) => translateMessage("en", key, { en: enLocale.messages }, params) };
  const imports = (id) => {
    if (id === "react") return hooks;
    if (id === "@/hooks/useI18n") return { useI18n: () => locale };
    if (id.startsWith("@/")) return jiti(id);
    return require(id);
  };
  new Function("require", "exports", "fetch", "setTimeout", "clearTimeout", compiled)(
    imports, exports, fetch, (callback) => { searchTimer = callback; }, () => { searchTimer = undefined; },
  );
  const render = ({ catalogReady = false, catalogFailed = false, runningState = "loading", runningIds = [] }) => {
    const filterAvailability = sessionFilterAvailability(filters, catalogReady, catalogFailed, runningState);
    const match = makeSessionFilter(filters, now);
    const matchesFilter = filterAvailability === "ready" && match
      ? makeSessionSearchFilter(match, listSessionFamilies(catalog), catalog, new Set(runningIds))
      : undefined;
    return exports.SessionSearch({ open: true, query: "Example", sessions: catalog, filterAvailability, matchesFilter });
  };
  const search = hooks.renderHook(render, {});
  return {
    async finishSearch() { await searchTimer(); search.flush(); },
    html: () => renderToStaticMarkup(search.result),
    update: (state) => search.rerender(state),
    requests,
  };
}

for (const [run, runningIds] of [["ended", []], ["running", [session.id]]]) {
  test(`${run} search waits for a valid snapshot and reuses already fetched hits`, async () => {
    const search = searchFixture({ time: "all", run });
    await search.finishSearch();
    search.update({ catalogReady: true });
    assert.match(search.html(), /aria-busy="true".*Loading/);
    assert.doesNotMatch(search.html(), /Sample conversation|No matching conversations/);

    search.update({ catalogReady: true, runningState: "ready", runningIds });
    assert.match(search.html(), /aria-busy="false".*Sample conversation/);
    assert.deepEqual(search.requests, ["/api/sessions/search?q=Example"]);
  });
}

for (const [source, state] of [
  ["running poll", { catalogReady: true, runningState: "unavailable" }],
  ["catalog", { catalogFailed: true, runningState: "ready" }],
]) {
  test(`an initial ${source} failure does not classify hits as ended`, async () => {
    const search = searchFixture({ time: "all", run: "ended" });
    await search.finishSearch();
    search.update(state);
    assert.match(search.html(), /aria-busy="false".*Could not apply conversation filters/);
    assert.doesNotMatch(search.html(), /Sample conversation|No matching conversations/);
  });
}

test("an early date search does not use summary-only row times", async () => {
  const search = searchFixture({ time: "today", run: "all" });
  await search.finishSearch();
  search.update({ runningState: "ready" });
  assert.match(search.html(), /aria-busy="true".*Loading/);
  assert.doesNotMatch(search.html(), /Sample conversation/);
});

test("search request failures remain visible while filter prerequisites load", async () => {
  const search = searchFixture({ time: "today", run: "running" }, { searchFails: true });
  await search.finishSearch();
  assert.match(search.html(), /aria-busy="false".*Could not search conversations/);
});
