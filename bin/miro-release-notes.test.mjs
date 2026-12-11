import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { generateReleaseNotes, loadReleases, previousCommit } from "./miro-release-notes.mjs";

const repo = "jiangxiaoyu66/pi-web";
const notesPath = "docs/miro-release-notes.md";
const description = "# 发布说明\n\n## 本次更新\n\n- 修复问卷提交后未关闭的问题。\n\n## 已知限制\n\n- 手机真机尚未验收。\n";
const script = fileURLToPath(new URL("./miro-release-notes.mjs", import.meta.url));

function fixture(t, initialDescription = description) {
  const cwd = mkdtempSync(join(tmpdir(), "miro-release-notes-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init");
  git("config", "user.name", "Release Test");
  git("config", "user.email", "release-test@example.invalid");
  git("config", "commit.gpgsign", "false");
  mkdirSync(join(cwd, "docs"));
  writeFileSync(join(cwd, "package.json"), '{"version":"0.22.0"}\n');
  if (initialDescription !== null) writeFileSync(join(cwd, notesPath), initialDescription);
  function commit(message = "更新中文说明") {
    git("add", ".");
    git("commit", "-m", message);
    return git("rev-parse", "HEAD");
  }
  const first = commit("初始发布");
  const release = (sha = first) => [{ tag_name: "miro-latest", body: `旧版本\n- **Commit**: \`${sha}\`\n` }];
  const generate = (releases = [], tag = "miro-latest") => generateReleaseNotes({ cwd, repo, tag, releases });
  return { cwd, git, commit, first, release, generate };
}

test("first release preserves maintained Chinese text and adds dynamic build/install/history", (t) => {
  const f = fixture(t);
  const result = f.generate();
  assert.ok(result.notes.startsWith(description.trim()));
  assert.match(result.notes, /\*\*Version\*\*: `0\.22\.0`/);
  assert.ok(result.notes.includes(`- **Commit**: \`${f.first}\``));
  assert.ok(result.notes.includes("pi-web-install-release.sh miro-latest"));
  assert.ok(result.notes.includes(`/commits/${f.first}`));
  assert.equal(result.releaseExists, false);
});

test("releases link the committed historical build notes so a rolling overwrite keeps them discoverable", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.cwd, "docs/miro-release-history.md"), "# 历史打包说明\n\n- 补录上一次构建。\n");
  const head = f.commit("补录历史");
  assert.ok(f.generate().notes.includes(`/blob/${head}/docs/miro-release-history.md`));
});

test("changed description compares against original Release body, not rolling tag ref", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.cwd, notesPath), description.replace("修复问卷提交后未关闭的问题", "增加提交失败时的错误说明"));
  const head = f.commit("新的更新项");
  f.git("tag", "miro-latest", head);
  const result = f.generate(f.release());
  assert.ok(result.notes.includes(`/compare/${f.first}...${head}`));
  assert.ok(result.notes.includes(`- ${head} 新的更新项`));
  assert.equal(result.releaseExists, true);
});

test("different HEAD with identical notes blob fails even when notes are touched", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.cwd, "change.txt"), "code change");
  f.commit("仅改代码");
  writeFileSync(join(f.cwd, notesPath), `${description}\n- 仅在工作区补充，不应采用。\n`);
  assert.throws(() => f.generate(f.release()), /内容相同.*先补本次描述/);
});

test("same SHA rerun may reuse current description", (t) => {
  const f = fixture(t);
  assert.match(f.generate(f.release()).notes, /同一提交重新打包/);
});

test("milestone tag also compares to miro-latest, preserving tag install command", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.cwd, notesPath), description.replace("修复问卷", "完善问卷"));
  const head = f.commit();
  const result = f.generate(f.release(), "miro-v0.22.0-1");
  assert.ok(result.notes.includes(`/compare/${f.first}...${head}`));
  assert.ok(result.notes.includes("pi-web-install-release.sh miro-v0.22.0-1"));
  assert.equal(result.releaseExists, false);
});

test("existing milestone is detected from list without failed view-as-not-found fallback", (t) => {
  const f = fixture(t);
  const releases = [...f.release(), { tag_name: "miro-v0.22.0-1", body: "milestone" }];
  assert.equal(f.generate(releases, "miro-v0.22.0-1").releaseExists, true);
});

test("migration permits previous commit without notes file", (t) => {
  const f = fixture(t, null);
  writeFileSync(join(f.cwd, notesPath), description);
  const head = f.commit();
  assert.ok(f.generate(f.release()).notes.includes(`/compare/${f.first}...${head}`));
});

test("missing committed description fails", (t) => {
  const f = fixture(t, null);
  assert.throws(() => f.generate(), /缺少已提交的 docs\/miro-release-notes.md/);
});

for (const [name, text] of [
  ["blank", " \n\n"],
  ["headings only", "# 更新\n## 本次更新\n## 已知限制\n"],
  ["empty bullets", "## 本次更新\n- \n## 已知限制\n- 无\n"],
  ["placeholder", "## 本次更新\n- 待补充\n## 已知限制\n- 无\n"],
  ["metadata only", "- **Version**: `0.22.0`\n- **Commit**: `abc`\n"],
  ["no limitation", "## 本次更新\n- 修复问卷提交问题。\n"],
  ["commented update", "## 本次更新\n<!--\n- 修复提交问题。\n-->\n## 已知限制\n- 无新增限制。\n"],
  ["code-only update", "## 本次更新\n```md\n- 修复提交问题。\n```\n## 已知限制\n- 无新增限制。\n"],
]) {
  test(`invalid description: ${name}`, (t) => {
    const f = fixture(t, text);
    assert.throws(() => f.generate(), /必须包含有效的中文说明项/);
  });
}

test("existing latest with missing, short or ambiguous baseline fails, never first release", () => {
  for (const body of ["", "- **Commit**: `123abcd`", `- **Commit**: \`${"a".repeat(40)}\`\n- **Commit**: \`${"b".repeat(40)}\``]) {
    assert.throws(() => previousCommit([{ tag_name: "miro-latest", body }]), /缺少唯一的完整 Commit SHA/);
  }
});

test("unknown baseline fails explicitly if fetch cannot obtain it", (t) => {
  const f = fixture(t);
  f.git("remote", "add", "origin", join(f.cwd, "absent-origin"));
  assert.throws(() => f.generate(f.release("a".repeat(40))), /无法取得原 Release 基线.*拒绝跳过/);
});

test("baseline absent locally is fetched by full SHA from real local origin", (t) => {
  const origin = fixture(t);
  const f = fixture(t, description.replace("修复问卷", "改进问卷"));
  f.git("remote", "add", "origin", origin.cwd);
  assert.throws(() => f.git("cat-file", "-e", `${origin.first}^{commit}`));
  const result = f.generate(origin.release());
  assert.ok(result.notes.includes(`/compare/${origin.first}...${f.first}`));
  assert.equal(f.git("rev-parse", `${origin.first}^{commit}`), origin.first);
});

function ghStub(f, body) {
  const bin = join(f.cwd, "fake-bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return `${bin}:${process.env.PATH}`;
}

for (const failure of ["HTTP 401: authentication failed", "network connection refused"]) {
  test(`CLI ${failure} stops generation without notes or outputs`, (t) => {
    const f = fixture(t);
    const path = ghStub(f, `echo "${failure}" >&2\nexit 1`);
    const output = join(f.cwd, "generated.md");
    const githubOutput = join(f.cwd, "github-output");
    const child = spawnSync(process.execPath, [script, repo, "miro-latest", output], {
      cwd: f.cwd, encoding: "utf8", env: { ...process.env, PATH: path, GITHUB_OUTPUT: githubOutput },
    });
    assert.equal(child.status, 1);
    assert.ok(child.stderr.includes(failure));
    assert.equal(existsSync(output), false);
    assert.equal(existsSync(githubOutput), false);
  });
}

test("CLI reads all release pages and writes notes plus workflow outputs", (t) => {
  const f = fixture(t);
  const pages = JSON.stringify([[{ tag_name: "other", body: "" }], f.release()]);
  const path = ghStub(f, `[ "$*" = 'api --paginate --slurp repos/${repo}/releases?per_page=100' ] || exit 9\nprintf '%s\\n' '${pages}'`);
  const output = join(f.cwd, "generated.md");
  const githubOutput = join(f.cwd, "github-output");
  const child = spawnSync(process.execPath, [script, repo, "miro-latest", output], {
    cwd: f.cwd, encoding: "utf8", env: { ...process.env, PATH: path, GITHUB_OUTPUT: githubOutput },
  });
  assert.equal(child.status, 0, child.stderr);
  assert.match(readFileSync(output, "utf8"), /同一提交重新打包/);
  assert.match(readFileSync(githubOutput, "utf8"), /release_exists=true\ntag=miro-latest/);
});

test("release list loader rejects malformed paginated API output", (t) => {
  const f = fixture(t);
  const path = ghStub(f, "printf '%s' '{}' ");
  const oldPath = process.env.PATH;
  try {
    process.env.PATH = path;
    assert.throws(() => loadReleases(repo, f.cwd), /Invalid GitHub release list/);
  } finally {
    process.env.PATH = oldPath;
  }
});
