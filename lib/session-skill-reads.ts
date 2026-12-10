import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { getTurnAnchors, type TurnAnchorMessage } from "./message-display";
import { normalizeToolCalls } from "./normalize";
import type { AssistantMessage, SessionEntry } from "./types";

export interface SessionSkillRead {
  filePath: string;
  toolCallId: string;
  entryId: string;
  turnEntryId: string;
  turnNumber: number;
}

function isWindowsPath(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || /^\\\\/.test(path) || /^\/\//.test(path);
}

/** Resolve recorded paths only; never inspect or grant access to their targets. */
export function resolveSkillReadPath(path: string, cwd: string, home = homedir()): string | null {
  if (!path || path.includes("\0")) return null;
  if (/^~[\\/]/.test(path)) {
    const paths = isWindowsPath(home) ? win32 : posix;
    path = paths.resolve(home, path.slice(2).replace(/[\\/]/g, paths.sep));
  }
  const paths = isWindowsPath(path) || (!posix.isAbsolute(path) && isWindowsPath(cwd)) ? win32 : posix;
  const normalized = path.replace(/[\\/]/g, paths.sep);
  // A missing/relative session cwd must not silently use the server process cwd.
  if (!paths.isAbsolute(normalized) && !paths.isAbsolute(cwd)) return null;
  if (paths.basename(normalized) !== "SKILL.md") return null;
  return paths.resolve(cwd, normalized);
}

// Keep these shapes aligned with session-reader's turnAnchorShape(): no message
// bodies, signatures, images, or compacted-context filtering are needed here.
function anchorShape(entry: SessionEntry): TurnAnchorMessage | null {
  switch (entry.type) {
    case "message":
      return entry.message.role === "system" || entry.message.role === "branchSummary" || entry.message.role === "compactionSummary" ? null : entry.message;
    case "compaction":
      return { role: "custom", customType: "compaction", display: true };
    case "branch_summary":
      return entry.summary ? { role: "user" } : null;
    case "custom_message":
      return { role: "custom", customType: entry.customType, display: entry.display };
    default:
      return null;
  }
}

/** Input must be the complete, root-first SessionManager.getBranch() snapshot. */
export function collectSessionSkillReads(
  branch: readonly SessionEntry[],
  cwd: string,
  options: { home?: string; openTail?: boolean } = {},
): SessionSkillRead[] {
  const home = options.home ?? homedir();
  const shown = branch.flatMap((entry) => {
    const shape = anchorShape(entry);
    return shape ? [{ entry, shape }] : [];
  });
  const anchors = getTurnAnchors(shown.map(({ shape }) => shape), { openTail: options.openTail });
  const returned = new Set(branch.flatMap((entry) => (
    entry.type === "message" && entry.message.role === "toolResult" ? [entry.message.toolCallId] : []
  )));
  const failed = new Set(branch.flatMap((entry) => (
    entry.type === "message" && entry.message.role === "toolResult" && entry.message.isError === true
      ? [entry.message.toolCallId] : []
  )));
  const seen = new Set<string>();
  const reads: SessionSkillRead[] = [];
  let turnNumber = 0;
  let turnEntryId = "";
  for (let index = 0; index < shown.length; index += 1) {
    const { entry } = shown[index];
    if (anchors[index]) {
      turnNumber += 1;
      turnEntryId = entry.id;
    } else if (turnNumber === 0) {
      turnNumber = 1;
    }
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const message = normalizeToolCalls(entry.message) as AssistantMessage;
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block.type !== "toolCall" || block.toolName !== "read" || !block.toolCallId
        || seen.has(block.toolCallId) || failed.has(block.toolCallId)) continue;
      // An aborted/error reply may contain calls the loop never executed.
      if ((message.stopReason === "aborted" || message.stopReason === "error") && !returned.has(block.toolCallId)) continue;
      const path = [block.input.path, block.input.file_path, block.input.filePath]
        .find((value): value is string => typeof value === "string" && value.length > 0);
      if (!path) continue;
      const filePath = resolveSkillReadPath(path, cwd, home);
      if (!filePath) continue;
      seen.add(block.toolCallId);
      reads.push({ filePath, toolCallId: block.toolCallId, entryId: entry.id, turnEntryId, turnNumber });
    }
  }
  return reads;
}
