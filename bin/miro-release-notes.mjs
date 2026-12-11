import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const notesPath = "docs/miro-release-notes.md";

function command(file, args, cwd) {
  return execFileSync(file, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 10 * 1024 * 1024 }).trim();
}

// List the original releases before editing anything. Authentication, pagination,
// JSON and network failures deliberately propagate; only an absent tag is new.
export function loadReleases(repo, cwd = process.cwd()) {
  const pages = JSON.parse(command("gh", ["api", "--paginate", "--slurp", `repos/${repo}/releases?per_page=100`], cwd));
  if (!Array.isArray(pages) || !pages.every(Array.isArray)) throw new Error("Invalid GitHub release list");
  return pages.flat();
}

export function previousCommit(releases) {
  const latest = releases.find((release) => release.tag_name === "miro-latest");
  if (!latest) return null;
  const matches = [...(latest.body ?? "").matchAll(/^- \*\*Commit\*\*: `([a-fA-F0-9]{40})`\s*$/gm)];
  if (matches.length !== 1) throw new Error("miro-latest 正文缺少唯一的完整 Commit SHA；请先修复原 Release，不能用滚动 tag 代替基线。");
  return matches[0][1].toLowerCase();
}

function validateDescription(description) {
  const text = description.replace(/<!--[\s\S]*?-->/g, "").replace(/```[\s\S]*?```/g, "");
  for (const heading of ["本次更新", "已知限制"]) {
    const section = text.match(new RegExp(`^## ${heading}\\s*\\n([\\s\\S]*?)(?=^##? |$(?![\\s\\S]))`, "m"))?.[1];
    const items = section?.split("\n").filter((line) => /^\s*(?:[-*+] |\d+\. )\S/.test(line)) ?? [];
    if (!items.some((line) => /[\u3400-\u9fff]/.test(line) && !/(TODO|TBD|待补充|待填写|占位|请填写|请补充)/i.test(line))) {
      throw new Error(`${notesPath} 的“${heading}”必须包含有效的中文说明项，不能只有标题或占位内容。`);
    }
  }
}

export function generateReleaseNotes({ cwd = process.cwd(), repo, tag, releases }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) throw new Error("Invalid repository");
  if (tag !== "miro-latest" && !/^miro-v[\w.-]+$/.test(tag ?? "")) throw new Error("Invalid release tag");
  const git = (...args) => command("git", args, cwd);
  const head = git("rev-parse", "HEAD");
  const version = JSON.parse(git("show", "HEAD:package.json")).version;
  let description;
  try {
    description = git("show", `HEAD:${notesPath}`);
  } catch (cause) {
    throw new Error(`缺少已提交的 ${notesPath}，请先补本次更新及已知限制。`, { cause });
  }
  validateDescription(description);
  const previous = previousCommit(releases);
  if (previous) {
    try {
      git("cat-file", "-e", `${previous}^{commit}`);
    } catch {
      try {
        git("fetch", "--no-tags", "origin", previous);
        git("cat-file", "-e", `${previous}^{commit}`);
      } catch (cause) {
        throw new Error(`无法取得原 Release 基线 ${previous}，拒绝跳过说明增量校验。`, { cause });
      }
    }
    if (previous !== head) {
      const oldBlob = git("ls-tree", previous, "--", notesPath);
      if (oldBlob && oldBlob === git("ls-tree", head, "--", notesPath)) {
        throw new Error(`${notesPath} 与原 Release ${previous} 内容相同；请维护者先补本次描述再发布。`);
      }
    }
  }
  const baseUrl = `https://github.com/${repo}`;
  const history = previous && previous !== head
    ? `完整差异：[${previous.slice(0, 7)} → ${head.slice(0, 7)}](${baseUrl}/compare/${previous}...${head})\n\n${git("log", "--format=- %H %s", `${previous}..${head}`)}`
    : previous === head
      ? `同一提交重新打包：[${head}](${baseUrl}/commit/${head})`
      : `首次发布（无 miro-latest 基线）：[提交记录](${baseUrl}/commits/${head})`;
  const archive = git("ls-tree", "HEAD", "--", "docs/miro-release-history.md")
    ? `\n## 历史打包说明\n\n[查看历史构建及对应更新](${baseUrl}/blob/${head}/docs/miro-release-history.md)\n`
    : "";
  return {
    version,
    shortSha: git("rev-parse", "--short", "HEAD"),
    releaseExists: releases.some((release) => release.tag_name === tag),
    notes: `${description}\n\n## 构建信息\n\n- **Version**: \`${version}\`\n- **Commit**: \`${head}\`\n\n## 安装 / 更新（macOS）\n\n\`\`\`bash\n~/.local/libexec/pi-web-install-release.sh ${tag}\n\`\`\`\n\n## 提交记录\n\n${history}\n${archive}`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [repo, tag, output] = process.argv.slice(2);
    if (!output) throw new Error("Usage: node bin/miro-release-notes.mjs owner/repo tag output.md");
    const result = generateReleaseNotes({ repo, tag, releases: loadReleases(repo) });
    writeFileSync(output, result.notes);
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `version=${result.version}\nshort_sha=${result.shortSha}\nrelease_exists=${result.releaseExists}\ntag=${tag}\n`);
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
