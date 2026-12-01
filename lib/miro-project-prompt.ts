import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

// resource-loader.js: only the first context file in each directory is used.
const contextNames = ['AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD'];
const preamble = 'You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.';
const cap = 64 * 1024;

// cwd is canonical and authorized by the route. Never expand variables, interpret
// Markdown includes, follow links, or open arbitrary names supplied by the client.
function source(cwd: string, name: string): string | undefined {
  const path = join(cwd, name);
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.nlink !== 1 || realpathSync(path) !== path || st.size > cap) throw new Error();
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.ino !== st.ino || opened.dev !== st.dev || realpathSync(path) !== path) throw new Error();
      const buf = Buffer.alloc(cap + 1);
      let n = 0;
      while (n <= cap) {
        const count = readSync(fd, buf, n, buf.length - n, null);
        if (!count) return buf.toString('utf8', 0, n).replace(/^\uFEFF/, '');
        n += count;
      }
      throw new Error();
    } finally { closeSync(fd); }
  } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw new Error('Unsafe or unreadable prompt source'); }
}

export type PromptPart = { text: string } | { id: string; label: string; source: string; text: string };

export function projectPromptPreview(cwd: string, trusted: boolean) {
  const skipped: string[] = [];
  function read(name: string) {
    try { return source(cwd, name); }
    catch { skipped.push(name); return null; }
  }
  const system = trusted ? read('.pi/SYSTEM.md') : undefined;
  const addendum = trusted ? read('.pi/APPEND_SYSTEM.md') : undefined;
  const files: { name: string; text: string }[] = [];
  // SDK core/system-prompt.js explicitly constructs sections from inputs. Build
  // the preview and its provenance together: never search rendered text for values.
  const parts: PromptPart[] = [];
  function section(...content: PromptPart[]) {
    if (parts.length) parts.push({ text: '\n\n' });
    parts.push(...content);
  }
  function file(id: string, label: string, name: string, text: string) {
    files.push({ name, text });
    return { id, label, source: name, text };
  }
  if (system) section(file('preamble', '项目开场', '.pi/SYSTEM.md', system));
  if (addendum) section({ text: '<addendum>\n' }, file('addendum', '附加指令', '.pi/APPEND_SYSTEM.md', addendum), { text: '\n</addendum>' });
  for (const name of contextNames) {
    const text = read(name);
    if (text === undefined) continue;
    if (text !== null) section(
      { text: '<project_context>\nProject-specific instructions and guidelines:\n\n<project_instructions path="' },
      { id: 'context-path', label: '指令路径', source: `${name} · SDK 上下文文件路径`, text: join(cwd, name) },
      { text: '">\n' },
      file('context', '项目指令', name, text),
      { text: '\n</project_instructions>\n</project_context>' },
    );
    break;
  }
  // Don't splice the default preamble into a partial project assembly: an
  // undisclosed global override could replace it.
  const defaultOpening = !parts.length && !skipped.length;
  if (defaultOpening) section({ text: preamble });
  section({ text: '<cwd>\n' }, { id: 'cwd', label: '工作目录', source: '当前项目目录 · SDK cwd 节', text: cwd.replace(/\\/g, '/') }, { text: '\n</cwd>' });
  return { files, skipped, trusted, defaultOpening, parts, assembled: parts.map(part => part.text).join('') };
}

type LiveSession = {
  sessionId: string;
  cwd: string;
  isAlive(): boolean;
  isRunning(): boolean;
  send(command: { type: 'get_state' }): Promise<unknown>;
};

export async function readLiveProjectPrompt(
  cwd: string,
  requested: string | null,
  infos: { id: string; name?: string }[],
  lookup: (id: string) => LiveSession | undefined,
) {
  function belongs(session: LiveSession | undefined, id: string): session is LiveSession {
    if (!session?.isAlive() || session.sessionId !== id || !isAbsolute(session.cwd)) return false;
    try { return realpathSync(session.cwd) === cwd; }
    catch { return false; }
  }
  const sessions = infos.flatMap(({ id, name }) => {
    const session = lookup(id);
    return belongs(session, id) ? [{ id, name, running: session.isRunning() }] : [];
  }).sort((a, b) => Number(b.running) - Number(a.running) || a.id.localeCompare(b.id));
  const id = requested ?? sessions[0]?.id;
  if (id === undefined) return { sessions, live: null };
  if (!sessions.some(session => session.id === id)) return null;
  const session = lookup(id);
  if (!belongs(session, id)) return null;
  // Same read-only snapshot used by the native session prompt view.
  const state = await session.send({ type: 'get_state' }) as { systemPrompt?: unknown };
  if (lookup(id) !== session || !belongs(session, id)) return null;
  return { sessions, live: { id, text: typeof state?.systemPrompt === 'string' ? state.systemPrompt : null } };
}

export type ProjectPromptPreview = ReturnType<typeof projectPromptPreview> & NonNullable<Awaited<ReturnType<typeof readLiveProjectPrompt>>>;
