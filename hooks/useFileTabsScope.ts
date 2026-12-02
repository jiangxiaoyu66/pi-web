import { createStoredChoice } from "./useStoredChoice";

/** File tabs share a project's workspace, or follow the main chat on screen. */
export type FileTabsScope = "project" | "session";

export const FILE_TABS_SCOPE_STORAGE_KEY = "pi-web:file-tabs-scope";
export const FILE_TABS_SCOPE_DEFAULT: FileTabsScope = "project";

export function parseFileTabsScope(raw: string | null): FileTabsScope {
  return raw === "session" ? "session" : FILE_TABS_SCOPE_DEFAULT;
}

const scope = createStoredChoice(FILE_TABS_SCOPE_STORAGE_KEY, parseFileTabsScope, FILE_TABS_SCOPE_DEFAULT);

export function setFileTabsScope(next: FileTabsScope): void {
  scope.set(next);
}

export function useFileTabsScope(): FileTabsScope {
  return scope.use();
}
