"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/hooks/useI18n";
import type { SkillContentResponse, SkillInfo, SkillsResponse } from "@/lib/api-types";
import type { SessionSkillRead } from "@/lib/session-skill-reads";
import { buildSkillTree, type SkillTreeNode } from "@/lib/skill-tree";
import { parseFrontmatter } from "@/lib/frontmatter";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { MarkdownBody } from "./MarkdownBody";
import { OpenInEditorButton } from "./OpenInEditor";
import "@/app/skills-overview.css";

export interface SkillsOverviewPanelProps {
  cwd: string;
  reads: SessionSkillRead[];
  turnEntryId?: string;
  onShowSession: () => void;
  onJumpToRead: (read: SessionSkillRead) => void;
  onClose: () => void;
}

type View = "session" | "all" | "turn";
type Scope = "all" | "project" | "global" | "path";

export function skillOverviewRecords(skills: SkillInfo[], reads: SessionSkillRead[], view: View, turnEntryId?: string) {
  const available = [...new Map(skills.map((skill) => [skill.filePath, skill])).values()];
  const relevantReads = view === "turn" ? reads.filter((read) => read.turnEntryId === turnEntryId) : reads;
  const paths = new Set(relevantReads.map((read) => read.filePath));
  const known = new Set(available.map((skill) => skill.filePath));
  return {
    available: view === "all" ? available : available.filter((skill) => paths.has(skill.filePath)),
    historicalPaths: [...paths].filter((path) => !known.has(path)),
  };
}

/** Flatten only an unambiguous local source; plugin and extra-path identities stay intact. */
export function skillOverviewTree(skills: SkillInfo[]): SkillTreeNode[] {
  return buildSkillTree(skills).map((scope) => {
    const locals = scope.children.filter((node) => node.type === "source" && node.kind === "local");
    if (locals.length !== 1) return scope;
    const local = locals[0];
    return {
      ...scope,
      children: scope.children.flatMap((node) => node === local ? node.children : [node]),
      leaves: [...scope.leaves, ...local.leaves],
    };
  });
}

function Icon({ kind }: { kind: "folder" | "file" | "close" | "chevron" }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "folder" ? <path d="M3 7V4h6l2 3h10v13H3Z" /> : kind === "file" ? <><path d="M14 2H6v20h12V6Z" /><path d="M14 2v5h5M9 12h6M9 16h6" /></> : kind === "close" ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="m9 5 7 7-7 7" />}
  </svg>;
}

function SkillDocument({ cwd, filePath }: { cwd: string; filePath: string }) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [body, setBody] = useState<string | null>(null);
  const [error, setError] = useState<"unavailable" | "contentError" | null>(null);
  const [linkError, setLinkError] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    setBody(null);
    setError(null);
    void (async () => {
      try {
        const params = new URLSearchParams({ cwd, filePath });
        const response = await fetch(`/api/skills/content?${params}`, { signal: controller.signal });
        if (response.status === 404) { setError("unavailable"); return; }
        const data = await readJsonOrThrow<SkillContentResponse>(response);
        if (typeof data.content !== "string") throw new Error("Invalid skill content response");
        if (!controller.signal.aborted) setBody(parseFrontmatter(data.content).rest.trim());
      } catch {
        if (!controller.signal.aborted) setError("contentError");
      }
    })();
    return () => controller.abort();
  }, [cwd, filePath, attempt]);
  return <div className="skill-overview-document" ref={root} tabIndex={0} aria-label={t("skillOverview.content")} aria-busy={body === null && !error}>
    {error ? <div className="skill-overview-empty" role="alert">{t(`skillOverview.${error}`)} <button type="button" onClick={() => setAttempt((n) => n + 1)}>{t("skillOverview.retry")}</button></div>
      : body === null ? <div className="skill-overview-empty" role="status">{t("skillOverview.loading")}</div>
        : body ? <MarkdownBody onNavigateLink={(href) => {
          setLinkError(false);
          if (!href.startsWith("#")) { setLinkError(true); return; }
          let anchor = href.slice(1);
          try { anchor = decodeURIComponent(anchor); } catch { /* Keep malformed fragments as literal text. */ }
          const heading = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-heading-anchor]") ?? []).find((node) => node.dataset.headingAnchor === anchor);
          if (heading && root.current) root.current.scrollTop += heading.getBoundingClientRect().top - root.current.getBoundingClientRect().top;
        }}>{body}</MarkdownBody>
          : <div className="skill-overview-empty">{t("skillOverview.emptyContent")}</div>}
    {linkError && <p role="status" className="skill-overview-empty">{t("skillOverview.documentLinkUnavailable")}</p>}
  </div>;
}

export function SkillsOverviewPanel({ cwd, reads, turnEntryId, onShowSession, onJumpToRead, onClose }: SkillsOverviewPanelProps) {
  const { t } = useI18n();
  const [requestedView, setView] = useState<{ turnEntryId?: string; view: View }>({ turnEntryId, view: turnEntryId ? "turn" : "session" });
  const view = requestedView.turnEntryId === turnEntryId ? requestedView.view : turnEntryId ? "turn" : "session";
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [catalog, setCatalog] = useState<{ cwd: string; skills: SkillInfo[] } | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const skills = useMemo(() => catalog?.cwd === cwd ? catalog.skills : [], [catalog, cwd]);
  const loading = catalog?.cwd !== cwd && !catalogError;

  useEffect(() => {
    const controller = new AbortController();
    setCatalog(null);
    setCatalogError(false);
    void (async () => {
      try {
        const response = await fetch(`/api/skills?${new URLSearchParams({ cwd })}`, { signal: controller.signal });
        const data = await readJsonOrThrow<SkillsResponse>(response);
        if (!Array.isArray(data.skills)) throw new Error("Invalid skills response");
        if (!controller.signal.aborted) setCatalog({ cwd, skills: data.skills });
      } catch {
        if (!controller.signal.aborted) setCatalogError(true);
      }
    })();
    return () => controller.abort();
  }, [cwd, attempt]);

  const records = useMemo(() => skillOverviewRecords(skills, reads, view, turnEntryId), [skills, reads, view, turnEntryId]);
  const search = query.trim().toLocaleLowerCase();
  const matches = (skill: SkillInfo) => [skill.name, skill.description, skill.filePath, ...(skill.grouping?.directorySegments ?? [])].join(" ").toLocaleLowerCase().includes(search);
  const tree = skillOverviewTree(records.available.filter(matches)).filter((node) => scope === "all" || node.scope === scope);
  const history = scope === "all" || scope === "path" ? records.historicalPaths.filter((path) => path.toLocaleLowerCase().includes(search)) : [];
  const visiblePaths = [...tree.flatMap((node) => node.skills.map((skill) => skill.filePath)), ...history];
  const selection = selectedPath && visiblePaths.includes(selectedPath) ? selectedPath : visiblePaths[0] ?? null;
  const selectedReads = selection ? reads.filter((read) => read.filePath === selection) : [];
  const turns = new Map<string, SessionSkillRead[]>();
  for (const read of selectedReads) turns.set(read.turnEntryId, [...(turns.get(read.turnEntryId) ?? []), read]);
  const relevantReads = view === "turn" ? reads.filter((read) => read.turnEntryId === turnEntryId) : reads;
  const readCounts = new Map<string, number>();
  for (const read of relevantReads) readCounts.set(read.filePath, (readCounts.get(read.filePath) ?? 0) + 1);
  const count = (mode: View) => {
    const result = skillOverviewRecords(skills, reads, mode, turnEntryId);
    return result.available.length + result.historicalPaths.length;
  };
  const row = (filePath: string, name: string, description: string, depth: number) => <button type="button" key={filePath}
    className={`skill-overview-row${selection === filePath ? " selected" : ""}`} style={{ paddingLeft: `${12 + Math.min(depth, 4) * 12}px` }}
    title={[filePath, description].filter(Boolean).join("\n")} aria-pressed={selection === filePath} onClick={() => setSelectedPath(filePath)}>
    <Icon kind="file" /><span className="skill-overview-name">{name}</span>
    {!!readCounts.get(filePath) && <span className="skill-overview-count" aria-label={t("skillOverview.readCount", { count: readCounts.get(filePath)! })}>{readCounts.get(filePath)}</span>}
  </button>;
  const group = (node: SkillTreeNode, depth: number): ReactNode => <div key={node.id}>
    <button type="button" className="skill-overview-group" style={{ paddingLeft: `${8 + Math.min(depth, 4) * 12}px` }} aria-expanded={!collapsed.has(node.id)}
      title={node.label} onClick={() => setCollapsed((current) => { const next = new Set(current); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })}>
      <span className={collapsed.has(node.id) ? "skill-overview-chevron" : "skill-overview-chevron open"}><Icon kind="chevron" /></span><Icon kind="folder" />
      <span className="skill-overview-name">{node.type === "scope" ? t(`skills.scope.${node.scope}`) : node.label}</span><span className="skill-overview-count">{node.skills.length}</span>
    </button>
    {!collapsed.has(node.id) && <>{node.children.map((child) => group(child, depth + 1))}{node.leaves.map((skill) => row(skill.filePath, skill.name, skill.description, depth + 1))}</>}
  </div>;

  return <div className="skill-overview-panel">
    <nav className="skill-overview-sidebar" aria-label={t("skillOverview.directory")}>
      <div className="skill-overview-controls">
        <div className="skill-overview-views" role="group" aria-label={t("skillOverview.range")}>
          {(["session", "all", ...(turnEntryId ? ["turn"] : [])] as View[]).map((mode) => <button type="button" key={mode} aria-pressed={view === mode} onClick={() => {
            setView({ turnEntryId, view: mode });
            if (mode === "session") onShowSession();
          }}>{t(`skillOverview.${mode}`)} <span>{count(mode)}</span></button>)}
        </div>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("skillOverview.search")} aria-label={t("skillOverview.search")} />
        <select value={scope} onChange={(event) => setScope(event.target.value as Scope)} aria-label={t("skillOverview.source")}>
          {(["all", "project", "global", "path"] as Scope[]).map((value) => <option key={value} value={value}>{t(value === "all" ? "skillOverview.allSources" : `skills.scope.${value}`)}</option>)}
        </select>
      </div>
      <div className="skill-overview-tree" tabIndex={0} aria-label={t("skillOverview.directory")} aria-busy={loading}>
        {loading && <div className="skill-overview-empty" role="status">{t("skillOverview.loading")}</div>}
        {catalogError && <div className="skill-overview-empty" role="alert">{t("skillOverview.catalogError")} <button type="button" onClick={() => setAttempt((n) => n + 1)}>{t("skillOverview.retry")}</button></div>}
        {tree.map((node) => group(node, 0))}
        {history.length > 0 && <><div className="skill-overview-history">{t("skillOverview.history")}</div>{history.map((path) => row(path, path, "", 0))}</>}
        {!loading && !catalogError && visiblePaths.length === 0 && <div className="skill-overview-empty">{t(search || scope !== "all" ? "skillOverview.noMatches" : view === "all" ? "skillOverview.noSkills" : "skillOverview.noReads")}</div>}
      </div>
    </nav>
    <section className="skill-overview-detail" aria-label={t("skillOverview.content")}>
      <div className="skill-overview-toolbar">
        <span className="skill-overview-path" title={selection ?? undefined}>{selection ?? t("skillOverview.selectSkill")}</span>
        {selection && <OpenInEditorButton target={{ path: selection, cwd }} />}
        <button type="button" className="skill-overview-close" aria-label={t("skillOverview.close")} onClick={onClose}><Icon kind="close" /></button>
      </div>
      {selection ? <SkillDocument key={`${cwd}\0${selection}`} cwd={cwd} filePath={selection} /> : <div className="skill-overview-document skill-overview-empty">{t("skillOverview.selectSkill")}</div>}
      {selection && <footer className="skill-overview-footer">
        <span>{t("skillOverview.readCount", { count: selectedReads.length })}</span>
        {[...turns].map(([id, items]) => <details key={id}>
          <summary>{t("skillOverview.turnReadCount", { turn: items[0].turnNumber, count: items.length })}</summary>
          <div className="skill-overview-read-links">{items.map((read, index) => <button key={`${read.entryId}:${read.toolCallId}:${index}`} type="button" onClick={() => onJumpToRead(read)}>{t("skillOverview.jumpToRead", { turn: read.turnNumber, index: index + 1 })}</button>)}</div>
        </details>)}
      </footer>}
    </section>
  </div>;
}
