import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true });
const { collectSessionSkillReads: collect, resolveSkillReadPath: resolve } = await jiti.import("./session-skill-reads.ts");
const entry = (id, message) => ({ type: "message", id, parentId: null, message });
const call = (id, path, name = "read") => ({ type: "toolCall", id, name, arguments: { path } });
const assistant = (id, content, stopReason = "toolUse") => entry(id, { role: "assistant", content, stopReason });
const user = (id) => entry(id, { role: "user", content: "Review the project" });
const result = (id, toolCallId, isError) => entry(id, { role: "toolResult", toolCallId, isError, content: [] });

test("resolves home, absolute, relative, and Windows paths without inspecting targets", () => {
  for (const [path, cwd, home, expected] of [
    ["./skills/../guide/SKILL.md", "/project", "/home/example", "/project/guide/SKILL.md"],
    ["~/skills/guide/SKILL.md", "/project", "/home/example", "/home/example/skills/guide/SKILL.md"],
    ["/other/SKILL.md", "/project", "/home/example", "/other/SKILL.md"],
    ["C:\\skills\\guide\\SKILL.md", "/project", "/home/example", "C:\\skills\\guide\\SKILL.md"],
    [".\\guide\\SKILL.md", "C:\\project", "C:\\Users\\example", "C:\\project\\guide\\SKILL.md"],
    ["~/guide/SKILL.md", "C:\\project", "C:\\Users\\example", "C:\\Users\\example\\guide\\SKILL.md"],
    ["\\\\server\\share\\guide\\SKILL.md", "/project", "/home/example", "\\\\server\\share\\guide\\SKILL.md"],
    ["skills\\guide\\SKILL.md", "/project", "/home/example", "/project/skills/guide/SKILL.md"],
  ]) assert.equal(resolve(path, cwd, home), expected);
  for (const path of ["", "guide/README.md", "guide/skill.md", "guide/SKILL.md.bak", "bad\0/SKILL.md"]) {
    assert.equal(resolve(path, "/project"), null);
  }
  assert.equal(resolve("guide/SKILL.md", ""), null);
});

test("counts only actual read calls, normalizes aliases, deduplicates IDs but not paths", () => {
  const reads = collect([user("u"), assistant("a", [
    call("one", "skills/guide/SKILL.md"), call("one", "skills/guide/SKILL.md"),
    call("two", "skills/guide/SKILL.md"), call("bash", "other/SKILL.md", "bash"),
    call("fake", "other/SKILL.md", "custom_read"), call("doc", "README.md"),
    call("", "other/SKILL.md"),
    { type: "toolCall", toolCallId: "three", toolName: "read", input: { file_path: "global/guide/SKILL.md" } },
    { type: "toolCall", id: "four", name: "read", arguments: { filePath: "/another/SKILL.md" } },
    { type: "text", text: 'read({path:"ignored/SKILL.md"})' },
    { type: "toolCall", id: "invalid", name: "read", arguments: { path: 42 } },
  ])], "/project");
  assert.deepEqual(reads.map((r) => r.toolCallId), ["one", "two", "three", "four"]);
  assert.equal(reads[0].filePath, reads[1].filePath);
  assert.notEqual(reads[0].filePath, reads[2].filePath);
  assert.deepEqual(reads[0], { filePath: "/project/skills/guide/SKILL.md", toolCallId: "one", entryId: "a", turnEntryId: "u", turnNumber: 1 });
});

test("excludes explicit error results only and keeps calls with pending results", () => {
  const reads = collect([user("u"), assistant("a", [
    call("failed", "one/SKILL.md"), call("ok", "two/SKILL.md"),
    call("pending", "three/SKILL.md"), call("legacy", "four/SKILL.md"),
  ]), result("r1", "failed", true), result("r2", "ok", false), result("r3", "legacy", undefined)], "/project");
  assert.deepEqual(reads.map((r) => r.toolCallId), ["ok", "pending", "legacy"]);
});

test("uses chat anchors across compaction, branch summaries, and extension-triggered turns", () => {
  const reads = collect([
    user("u"), assistant("a1", [call("c1", "guide/SKILL.md")], "stop"),
    { type: "custom_message", id: "hidden", customType: "extension", display: false },
    assistant("a2", [call("c2", "guide/SKILL.md")], "stop"),
    { type: "compaction", id: "compact" }, assistant("a3", [call("c3", "guide/SKILL.md")]),
    { type: "branch_summary", id: "summary", summary: "Earlier branch" },
    assistant("a4", [call("c4", "guide/SKILL.md")]),
    { type: "message", id: "system", message: { role: "system" } },
    { type: "custom_message", id: "notice", customType: "extension", display: true },
    assistant("a5", [call("c5", "guide/SKILL.md")]),
  ], "/project");
  assert.deepEqual(reads.map((r) => [r.turnNumber, r.turnEntryId]), [[1, "u"], [2, "hidden"], [3, "compact"], [4, "summary"], [4, "summary"]]);
});

test("handles empty and anchorless branches and does not cap history at a page", () => {
  assert.deepEqual(collect([], "/project"), []);
  const first = collect([assistant("a", [call("c", "guide/SKILL.md")])], "/project")[0];
  assert.equal(first.turnNumber, 1);
  assert.equal(first.turnEntryId, "");
  const branch = [];
  for (let i = 0; i < 120; i++) branch.push(user(`u${i}`), assistant(`a${i}`, [call(`c${i}`, "guide/SKILL.md")]));
  const reads = collect(branch, "/project");
  assert.equal(reads.length, 120);
  assert.equal(reads.at(-1).turnNumber, 120);
});

test("does not count calls in an aborted/error reply unless a result proves they ran", () => {
  const reads = collect([user("u"),
    assistant("aborted", [call("never", "one/SKILL.md"), call("ran", "two/SKILL.md")], "aborted"),
    result("r", "ran", false),
    assistant("failed", [call("not-run", "three/SKILL.md")], "error"),
  ], "/project");
  assert.deepEqual(reads.map((read) => read.toolCallId), ["ran"]);
});

test("accepts the chat openTail option without moving earlier skill reads", () => {
  const branch = [user("u"), assistant("a", [call("c", "guide/SKILL.md")], "stop"),
    { type: "custom_message", id: "pending", customType: "extension", display: false }];
  assert.deepEqual(collect(branch, "/project", { openTail: true }), collect(branch, "/project", { openTail: false }));
});
