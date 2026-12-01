import { lstatSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import lockfile from "proper-lockfile";
import { writePrivateFileAtomicSync } from "./atomic-file";
import { serializeByKey } from "./key-serializer";

import { readRegularFileText } from "./regular-file";

const MAX_BYTES = 128 * 1024;
type Flags = Record<string, boolean>;
type Overrides = { skills: Flags; agents: Flags };
const empty = (): Overrides => ({ skills: Object.create(null), agents: Object.create(null) });
const validName = (name: unknown): name is string => typeof name === "string" && /^[\p{L}\p{N}_][\p{L}\p{N}_. -]{0,127}$/u.test(name) && name.trim() === name && !(name in Object.prototype) && name !== "prototype";
const invalid = () => new Error("Invalid project overrides");

function location(cwd: string) {
  const dir = join(cwd, ".pi");
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw invalid();
  return { dir, file: join(dir, "miro-project-overrides.json") };
}

export function readProjectOverrides(cwd: string): Overrides {
  const { file } = location(cwd);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  const result = empty();
  if (!stat) return result;
  if (!stat.isFile() || stat.nlink !== 1) throw invalid();
  const text = readRegularFileText(file, MAX_BYTES);
  if (!text) throw invalid();
  const data = JSON.parse(text);
  for (const kind of ["skills", "agents"] as const) {
    const flags = data?.[kind];
    if (!flags || typeof flags !== "object" || Array.isArray(flags)) throw invalid();
    for (const [name, flag] of Object.entries(flags)) {
      if (!validName(name) || typeof flag !== "boolean") throw invalid();
      result[kind][name] = flag;
    }
  }
  return result;
}

type Kind = "skills" | "agents";
function assertKind(kind: unknown): asserts kind is Kind {
  if (kind !== "skills" && kind !== "agents") throw invalid();
}
/** Narrow the validated input to what `applyPatch` takes. */
function assertNameAndFlag(name: unknown, enabled: unknown): asserts name is string {
  if (!validName(name) || (enabled !== null && typeof enabled !== "boolean")) throw invalid();
}
type PatchInput = { name: string; enabled: boolean | null };

/** One edit on a freshly read document; writes only when something changes. */
function applyPatch(cwd: string, kind: Kind, name: string, enabled: boolean | null): Overrides {
  const before = snapshot(cwd);
  const data = readProjectOverrides(cwd);
  if (enabled === null && !Object.keys(data[kind]).some(key => kind === "agents" ? key.toLowerCase() === name.toLowerCase() : key === name)) return data;
  if (kind === "agents") {
    for (const key of Object.keys(data.agents)) if (key.toLowerCase() === name.toLowerCase()) delete data.agents[key];
  }
  if (enabled === null) delete data[kind][name];
  else data[kind][name] = enabled;
  const text = JSON.stringify(data, null, 2) + "\n";
  if (Buffer.byteLength(text) > MAX_BYTES) throw invalid();
  const { dir, file } = location(cwd);
  mkdirSync(dir, { recursive: true });
  // Refuse rather than overwrite a document another writer renamed in between.
  if (documentChanged(before, snapshot(cwd))) {
    throw new Error("Project overrides changed while this edit was being prepared; retry");
  }
  writePrivateFileAtomicSync(file, text);
  return data;
}

/** Identity of the on-disk document, or null when there is none yet. */
function snapshot(cwd: string): { mtimeMs: number; size: number } | null {
  const stat = lstatSync(location(cwd).file, { throwIfNoEntry: false });
  return stat?.isFile() ? { mtimeMs: stat.mtimeMs, size: stat.size } : null;
}

/**
 * Whether the document at `now` is a different write than the one at `before`.
 * A document that did not exist before and still does not is unchanged; one that
 * appeared, vanished or was renamed (new mtime, possibly new size) is changed.
 */
export function documentChanged(before: { mtimeMs: number; size: number } | null, now: { mtimeMs: number; size: number } | null): boolean {
  if (before === null || now === null) return before !== now;
  return now.mtimeMs !== before.mtimeMs || now.size !== before.size;
}

/**
 * Synchronous read-modify-write without a cross-process lock, for callers that
 * already serialize their writes (tests and scripts; no request handler uses it).
 * It cannot wait for `patchProjectOverridesLocked`, so if a locked write landed
 * between its read and its rename it fails loudly instead of dropping that key.
 */
export function patchProjectOverrides(cwd: string, kind: unknown, name: unknown, enabled: unknown) {
  assertKind(kind);
  assertNameAndFlag(name, enabled);
  return applyPatch(cwd, kind, name, enabled as boolean | null);
}

// Route handlers are bundled separately and hot reload re-evaluates modules; globalThis keeps one queue per process.
const QUEUE_KEY: symbol = Symbol.for("pi-web:miro-project-overrides-write-queue");

// About three seconds of retries in all; writes are serialized before the lock, so only another process holds it, briefly.
const LOCK_OPTIONS = {
  realpath: false,
  // Never steal a live writer's lock after an event-loop pause.
  stale: Infinity,
  retries: { retries: 10, factor: 2, minTimeout: 25, maxTimeout: 500 },
  onCompromised: (error: Error) => {
    console.warn(`[pi-web] a project overrides lock was compromised: ${error.message}`);
  },
};

/**
 * `patchProjectOverrides` as one serialized, cross-process-locked edit: the
 * document is read again inside the lock, so a change another request or
 * process wrote while this one waited is kept, not overwritten.
 */
export function patchProjectOverridesLocked(cwd: string, kind: unknown, name: unknown, enabled: unknown): Promise<Overrides> {
  let file: string;
  let patch: PatchInput;
  try {
    assertKind(kind);
    assertNameAndFlag(name, enabled);
    const located = location(cwd);
    mkdirSync(located.dir, { recursive: true });
    file = located.file;
    patch = { name, enabled: enabled as boolean | null };
  } catch (error) {
    return Promise.reject(error);
  }
  return serializeByKey(QUEUE_KEY, file, async () => {
    let release: () => Promise<void>;
    try {
      release = await lockfile.lock(file, LOCK_OPTIONS);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ELOCKED") throw new Error("Project overrides are locked by another process");
      throw error;
    }
    try {
      return applyPatch(cwd, kind, patch.name, patch.enabled);
    } finally {
      await release();
    }
  });
}
