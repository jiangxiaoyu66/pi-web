import { getBrowserStorage } from "./browser-storage";

export const SESSION_TIME_FILTERS = ["all", "today", "last3Days"] as const;
export const SESSION_RUN_FILTERS = ["all", "running", "ended"] as const;

export interface SidebarSessionFilters {
  time: typeof SESSION_TIME_FILTERS[number];
  run: typeof SESSION_RUN_FILTERS[number];
}

export const DEFAULT_SESSION_FILTERS: SidebarSessionFilters = { time: "all", run: "all" };
const STORAGE_KEY = "pi-web:sidebar-session-filters";

export function hasSessionFilters({ time, run }: SidebarSessionFilters): boolean {
  return time !== "all" || run !== "all";
}

export function loadSessionFilters(storage: Pick<Storage, "getItem"> | null = getBrowserStorage()): SidebarSessionFilters {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    const saved: unknown = raw ? JSON.parse(raw) : null;
    if (saved === null || typeof saved !== "object" || Array.isArray(saved)) return DEFAULT_SESSION_FILTERS;
    const { time, run } = saved as Record<string, unknown>;
    return {
      time: time === "today" || time === "last3Days" ? time : "all",
      run: run === "running" || run === "ended" ? run : "all",
    };
  } catch {
    return DEFAULT_SESSION_FILTERS;
  }
}

export function saveSessionFilters(filters: SidebarSessionFilters, storage: Pick<Storage, "setItem" | "removeItem"> | null = getBrowserStorage()): void {
  try {
    if (hasSessionFilters(filters)) storage?.setItem(STORAGE_KEY, JSON.stringify(filters));
    else storage?.removeItem(STORAGE_KEY);
  } catch {
    // The current page still uses the choice when browser storage is unavailable.
  }
}

export type SessionFilterMatcher = (modified: string, running: boolean) => boolean;
export type SessionFilterAvailability = "loading" | "unavailable" | "ready";

export function isRunningSnapshot(ids: unknown): ids is string[] {
  return Array.isArray(ids) && ids.every((id) => typeof id === "string");
}

export function sessionFilterAvailability(
  filters: SidebarSessionFilters,
  catalogReady: boolean,
  catalogFailed: boolean,
  running: SessionFilterAvailability,
): SessionFilterAvailability {
  if (!hasSessionFilters(filters)) return "ready";
  // Summary rows can lack family relations as well as real activity times.
  if (!catalogReady) return catalogFailed ? "unavailable" : "loading";
  return filters.run === "all" ? "ready" : running;
}

/** `today` is the viewer's local day start, not the server's or UTC midnight. */
export function makeSessionFilter({ time, run }: SidebarSessionFilters, today: number): SessionFilterMatcher | undefined {
  if (time === "all" && run === "all") return undefined;

  const localDay = (offset: number) => {
    const date = new Date(today);
    date.setDate(date.getDate() + offset);
    return date.setHours(0, 0, 0, 0);
  };
  const since = time === "last3Days" ? localDay(-2) : today;
  const until = time === "all" ? Infinity : localDay(1);

  return (modified, running) => {
    if (run !== "all" && running !== (run === "running")) return false;
    if (time === "all") return true;
    const timestamp = Date.parse(modified);
    return timestamp >= since && timestamp < until;
  };
}
