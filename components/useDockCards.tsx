import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ExtensionStatusItem } from "@/lib/types";
import { DockCard, type Dock } from "./DockCard";
import styles from "./DockCard.module.css";

type Registration = Dock & { command: string };
const emptyCards: Registration[] = [];
const preference = (command: string) => `pi-web.dock-placement.${command}`;

function placed(card: Registration): Registration {
  try {
    const placement = localStorage.getItem(preference(card.command));
    if (placement === "top" || placement === "bottom") return { ...card, placement };
  } catch (error) {
    console.warn("[pi-web] Cannot read dock placement", error);
  }
  return card;
}

export function useDockCards(session: string | null, revision: number, toolbar: HTMLElement | null | undefined, statuses: ExtensionStatusItem[]) {
  const [state, setState] = useState<{ session: string; cards: Registration[] }>();
  const [active, setActive] = useState<string>();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>();
  const [error, setError] = useState("");
  const queue = useRef(Promise.resolve());
  const refresh = useCallback((action?: { id: string; message: unknown }, signal?: AbortSignal) => {
    if (!session) return;
    // Serialize mutations and reads so an older snapshot can't undo a newer toggle.
    queue.current = queue.current.then(async () => {
      if (signal?.aborted) return;
      const response = action ? await fetch("/api/web-plugins", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session, ...action }),
      }) : await fetch(`/api/web-plugins?session=${encodeURIComponent(session)}&docks=1`, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { docks } = await response.json() as { docks: Registration[] };
      if (!signal?.aborted) {
        setState({ session, cards: docks });
        setError("");
      }
    }).catch((cause) => {
      if (signal?.aborted) return;
      console.warn("[pi-web] Dock request failed", cause);
      setError(action ? "插件操作未确认，请刷新面板核对" : "插件面板加载失败");
    });
  }, [session]);
  useEffect(() => {
    const controller = new AbortController();
    refresh(undefined, controller.signal);
    return () => controller.abort();
  }, [refresh, revision]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.type === "pointerdown" && e.target instanceof Element && e.target.closest("[data-dock-menu]")) return;
      setMenu(undefined);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, [menu]);

  const cards = state?.session === session ? state.cards : emptyCards;
  // Commands publish status even when only task details (not the count) change.
  // Compare the matching items by identity, ignoring unrelated status traffic.
  const previousStatuses = useRef(statuses);
  useEffect(() => {
    const previous = previousStatuses.current;
    previousStatuses.current = statuses;
    if (cards.some(({ command }) => {
      const key = `command:/${command}`;
      return previous.find(item => item.key === key) !== statuses.find(item => item.key === key);
    })) refresh();
  }, [cards, statuses, refresh]);
  const docks = cards.map(placed);
  const target = cards.find((card) => card.id === menu?.id);
  function move(card: Registration, position?: Dock["placement"]) {
    try {
      if (position) localStorage.setItem(preference(card.command), position);
      else localStorage.removeItem(preference(card.command));
    } catch (cause) {
      console.warn("[pi-web] Cannot save dock placement", cause);
      setError("无法保存面板位置，请检查浏览器存储权限");
    }
    setMenu(undefined);
  }
  function button(card: Registration) {
    return <button key={card.id} type="button" className={styles.trigger}
      aria-expanded={active === card.id} title={`${card.label} · 右键调整位置`}
      onClick={() => setActive(active === card.id ? undefined : card.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        setMenu({ id: card.id, x: Math.max(0, Math.min(rect.left, window.innerWidth - 144)),
          y: rect.top > 120 ? rect.top - 116 : rect.bottom + 3 });
      }}>{card.label}</button>;
  }
  const bottom = docks.filter((card) => card.placement === "bottom");
  return {
    replacesWidget: (key: string) => cards.some(({ command }) => key === `command:/${command}`),
    statuses: cards.length ? statuses.filter(({ key }) => !cards.some(({ command }) => key === `command:/${command}`)) : statuses,
    buttons: bottom.length ? bottom.map(button) : null,
    panels: <>
      {toolbar && createPortal(docks.filter((card) => card.placement === "top").map(button), toolbar)}
      {menu && target && createPortal(<div data-dock-menu role="group" aria-label="面板位置" className={styles.menu} style={{ left: menu.x, top: menu.y }}>
        <button type="button" onClick={() => move(target, "top")}>移至顶部</button>
        <button type="button" onClick={() => move(target, "bottom")}>移至底部</button>
        <button type="button" onClick={() => move(target)}>恢复默认位置</button>
      </div>, document.body)}
      {error && <div role="alert" className="text-danger text-xs">{error} <button onClick={() => refresh()}>刷新</button></div>}
      {session && docks.map((dock) => <DockCard key={dock.id} sessionId={session} dock={dock} open={active === dock.id}
        onClose={() => setActive(undefined)} onMessage={(message) => refresh({ id: dock.id, message })} />)}
    </>,
  };
}
