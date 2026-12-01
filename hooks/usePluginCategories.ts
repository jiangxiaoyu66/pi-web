import { useMemo, useSyncExternalStore } from "react";
import { createMcpCategoriesClient } from "../lib/mcp-categories-client";

const refreshEvent = 'pi-web:refresh-plugin-groups';
export function refreshPluginCategories() { window.dispatchEvent(new Event(refreshEvent)); }

function createWorkspaceStore(cwd: string) {
  const query = new URLSearchParams({ cwd });
  const client = createMcpCategoriesClient({
    domain: 'plugin-groups',
    fetch: (url, init) => fetch(`${url}?${query}`, init),
    storage: () => { throw new Error('Plugin categories never use browser storage'); },
  });
  const onRefresh = () => { void client.refresh(); };
  const onVisibility = () => { if (document.visibilityState === 'visible') onRefresh(); };
  return {
    ...client,
    subscribe(listener: () => void) {
      const unsubscribe = client.subscribe(listener);
      window.addEventListener('focus', onRefresh);
      window.addEventListener(refreshEvent, onRefresh);
      document.addEventListener('visibilitychange', onVisibility);
      onRefresh();
      return () => {
        unsubscribe();
        window.removeEventListener('focus', onRefresh);
        window.removeEventListener(refreshEvent, onRefresh);
        document.removeEventListener('visibilitychange', onVisibility);
      };
    },
  };
}

export function usePluginGroupCategories(cwd: string) {
  const client = useMemo(() => createWorkspaceStore(cwd), [cwd]);
  return { ...useSyncExternalStore(client.subscribe, client.getSnapshot, client.getServerSnapshot),
    apply: client.apply, refresh: client.refresh, skipBrowserMigration: client.skipBrowserMigration };
}
