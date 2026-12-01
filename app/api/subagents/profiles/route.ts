import { NextResponse } from "next/server";
import { existsSync } from "fs";
import { isDeepStrictEqual } from "node:util";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import {
  deleteSubagentProfile,
  listSubagentProfileSources,
  saveSubagentProfile,
  type SubagentProfile,
  type SubagentProfileWrite,
  type SubagentWritableScope,
} from "@/lib/subagents";
import { writeDisabledBuiltInSubagent, writeInheritedBuiltIn } from "@/lib/subagent-settings";

export const dynamic = "force-dynamic";

async function validateCwd(cwd: unknown): Promise<string> {
  if (typeof cwd !== "string" || !cwd || !existsSync(cwd)) throw new Error("Valid cwd required");
  if (!isExistingFilePathAllowed(cwd, await getAllowedFileRoots())) throw new Error("Access denied");
  return cwd;
}

function validateScope(scope: unknown): SubagentWritableScope {
  if (scope !== "global" && scope !== "project") throw new Error("scope must be global or project");
  return scope;
}

/** A built-in has no file to save or delete, but its switch is persisted all the same. */
function validateToggleScope(scope: unknown): SubagentWritableScope | "builtin" {
  if (scope === "builtin") return scope;
  if (scope !== "global" && scope !== "project") throw new Error("scope must be global, project, or builtin");
  return scope;
}

export async function GET(req: Request) {
  try {
    const cwd = await validateCwd(new URL(req.url).searchParams.get("cwd"));
    return NextResponse.json({ profiles: listSubagentProfileSources(cwd) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
  }
}

// Serialize complete mutation requests (including batches), not just individual
// file writes. A rejected request must not poison the queue.
let mutations: Promise<unknown> = Promise.resolve();
function serialize(handler: (req: Request) => Promise<Response>, req: Request) {
  const result = mutations.then(() => handler(req));
  mutations = result.catch(() => undefined);
  return result;
}
export function PUT(req: Request) { return serialize(putProfile, req); }
export function PATCH(req: Request) { return serialize(patchProfiles, req); }
export function DELETE(req: Request) { return serialize(deleteProfile, req); }

async function putProfile(req: Request) {
  try {
    const body = await req.json() as {
      cwd?: unknown;
      scope?: unknown;
      profile?: SubagentProfileWrite;
      expectedProjectProfile?: SubagentProfile;
      /** Save a project profile only when the project holds none of that name: a copy made from an inherited one never replaces a file. */
      createOnly?: unknown;
    };
    const cwd = await validateCwd(body.cwd);
    const scope = validateScope(body.scope);
    if (!body.profile || typeof body.profile.name !== "string") {
      return NextResponse.json({ error: "profile required" }, { status: 400 });
    }
    if (body.createOnly !== undefined) {
      if (scope !== "project" || typeof body.createOnly !== "boolean") {
        return NextResponse.json({ error: "createOnly applies to a project profile" }, { status: 400 });
      }
      const name = body.profile.name;
      const taken = body.createOnly && listSubagentProfileSources(cwd).some(p => p.scope === "project" && p.name.toLowerCase() === name.toLowerCase());
      if (taken) return NextResponse.json({ error: "此项目已有同名角色，未覆盖" }, { status: 409 });
    }
    if (body.expectedProjectProfile !== undefined) {
      const name = body.profile.name;
      const current = scope === 'project' && listSubagentProfileSources(cwd).find(p => p.scope === 'project' && p.name.toLowerCase() === name.toLowerCase());
      if (!current || !isDeepStrictEqual(JSON.parse(JSON.stringify(current)), body.expectedProjectProfile)) {
        return NextResponse.json({ error: '项目角色来源或内容已变化，请重新打开后编辑' }, { status: 409 });
      }
    }
    return NextResponse.json({ profile: saveSubagentProfile(cwd, scope, body.profile, body.createOnly === true) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
  }
}

async function patchProfiles(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.profiles)) return patchOne(new Request(req.url, { method: "PATCH", body: JSON.stringify(body) }));
  try {
    await validateCwd(body.cwd);
    if (typeof body.enabled !== "boolean" || !body.profiles.length || body.profiles.length > 1000) throw new Error("enabled and 1–1000 profiles required");
    const results = [];
    for (const item of body.profiles) {
      const response = await patchOne(new Request(req.url, { method: "PATCH", body: JSON.stringify({ cwd: body.cwd, scope: item?.scope, name: item?.name, enabled: body.enabled }) }));
      results.push({ scope: item?.scope, name: item?.name, ok: response.ok, ...await response.json() });
    }
    return NextResponse.json({ results });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
  }
}

// All profile read/modify/write operations below are synchronous after cwd
// validation: no await may separate discovery from the persisted write. This
// gives requests a single event-loop critical section, including built-ins.
async function patchOne(req: Request) {
  try {
    const body = await req.json() as { cwd?: unknown; scope?: unknown; name?: unknown; enabled?: unknown; setting?: unknown };
    const cwd = await validateCwd(body.cwd);
    const scope = validateToggleScope(body.scope);
    if (typeof body.name !== "string") return NextResponse.json({ error: "name required" }, { status: 400 });
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "enabled required" }, { status: 400 });
    const name = body.name;
    const source = listSubagentProfileSources(cwd).find((profile) =>
      profile.scope === scope && profile.name.toLowerCase() === name.toLowerCase()
    );
    if (!source) return NextResponse.json({ error: "Agent profile not found" }, { status: 404 });
    if (body.setting === 'inheritInProjects' && scope === 'builtin') {
      writeInheritedBuiltIn(source.name, body.enabled);
      return NextResponse.json({ profile: { ...source, inheritInProjects: body.enabled } });
    }
    if (body.setting !== undefined) return NextResponse.json({ error: 'Unsupported profile setting' }, { status: 400 });
    if (source.enabled === body.enabled) return NextResponse.json({ profile: source });
    if (scope === "builtin") {
      writeDisabledBuiltInSubagent(source.name, !body.enabled);
      return NextResponse.json({ profile: { ...source, enabled: body.enabled } });
    }
    const profile: Omit<SubagentProfile, "scope" | "filePath"> = {
      name: source.name,
      displayName: source.displayName,
      description: source.description,
      systemPrompt: source.systemPrompt,
      tools: source.tools,
      ...(source.extensionTools !== undefined ? { extensionTools: [...source.extensionTools] } : {}),
      ...(source.disallowedExtensionTools !== undefined ? { disallowedExtensionTools: [...source.disallowedExtensionTools] } : {}),
      loadSkills: source.loadSkills,
      ...(source.skills !== undefined ? { skills: [...source.skills] } : {}),
      loadExtensions: source.loadExtensions,
      ...(source.extensions !== undefined ? { extensions: [...source.extensions] } : {}),
      codemode: source.codemode,
      mcp: source.mcp,
      mcpServers: source.mcpServers,
      promptMode: source.promptMode,
      model: source.model,
      thinking: source.thinking,
      maxTurns: source.maxTurns,
      inheritContext: source.inheritContext,
      runInBackground: source.runInBackground,
      color: source.color,
      isolation: source.isolation,
      persistSession: source.persistSession,
      enabled: source.enabled,
    };
    return NextResponse.json({ profile: saveSubagentProfile(cwd, scope, { ...profile, enabled: body.enabled }, false, body.enabled) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
  }
}

async function deleteProfile(req: Request) {
  try {
    const body = await req.json() as { cwd?: unknown; scope?: unknown; name?: unknown };
    const cwd = await validateCwd(body.cwd);
    const scope = validateScope(body.scope);
    if (typeof body.name !== "string") return NextResponse.json({ error: "name required" }, { status: 400 });
    deleteSubagentProfile(cwd, scope, body.name);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: message === "Access denied" ? 403 : 400 });
  }
}
