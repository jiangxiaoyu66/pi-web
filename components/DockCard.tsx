"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useResizablePanel } from "@/hooks/useResizablePanel";
import { loadWebCardModule, WebCardFrame } from "./WebCardFrame";
import styles from "./DockCard.module.css";

export interface Dock {
  id: string;
  command: string;
  placement: "top" | "bottom";
  layout: "overlay" | "push";
  width: number;
  label: string;
  props: unknown;
}

interface DockCardProps {
  sessionId: string;
  dock: Dock;
  open: boolean;
  onClose: () => void;
  onMessage: (message: unknown) => void;
}

const defaultHeight = 280;
function maxHeight() {
  return Math.floor((window.visualViewport?.height ?? window.innerHeight) * 0.7);
}

export function DockCard(props: DockCardProps) {
  return <LazyDock key={JSON.stringify([props.sessionId, props.dock.id])} {...props} />;
}

function LazyDock(props: DockCardProps) {
  const [opened, setOpened] = useState(props.open);
  if (!opened && props.open) setOpened(true);
  return opened ? <MountedDock {...props} /> : null;
}

function MountedDock({ sessionId, dock, open, onClose, onMessage }: DockCardProps) {
  const { t } = useI18n();
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const loadModule = useCallback(() => loadWebCardModule({ session: sessionId, dock: dock.id }), [sessionId, dock.id]);
  const onReady = useCallback(() => setStatus("ready"), []);
  const onFailed = useCallback(() => setStatus("failed"), []);
  const heightRef = useRef(defaultHeight);
  const { panelRef, separatorProps, isResizing, reclampWidth } = useResizablePanel({
    ariaLabel: `Resize ${dock.label}`,
    axis: "vertical",
    growthDirection: dock.placement === "top" ? "down" : "up",
    cssVariable: "--dock-height",
    defaultWidth: defaultHeight,
    minWidth: 96,
    maxWidth: 640,
    getMaxWidth: maxHeight,
    persistClamp: false,
    storageKey: `pi-web.dock-height.${dock.command}`,
    widthRef: heightRef,
  });

  const defaultWidth = dock.width ?? 420;
  const widthRef = useRef(defaultWidth);
  const getAvailableWidth = useCallback(
    () => panelRef.current?.parentElement?.clientWidth || window.innerWidth,
    [panelRef],
  );
  const { panelRef: slotRef, separatorProps: widthProps, isResizing: resizingWidth, reclampWidth: fitWidth } = useResizablePanel({
    ariaLabel: t("layout.resizeExtensionPanel"),
    growthDirection: "right",
    cssVariable: "--dock-width",
    defaultWidth,
    minWidth: Math.min(280, defaultWidth),
    maxWidth: Number.MAX_SAFE_INTEGER,
    getMaxWidth: getAvailableWidth,
    persistClamp: false,
    storageKey: `pi-web.dock-width.${dock.command}`,
    widthRef,
  });

  useEffect(() => {
    const slot = slotRef.current;
    if (!open || !slot) return;
    const observer = new ResizeObserver(fitWidth);
    observer.observe(slot);
    return () => observer.disconnect();
  }, [open, slotRef, fitWidth]);

  useEffect(() => {
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", reclampWidth);
    return () => viewport?.removeEventListener("resize", reclampWidth);
  }, [reclampWidth]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    // Only claim Escape in this composer, not in another chat or a dialog.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (!panel.getClientRects().length || !(event.target instanceof Element)) return;
      if (event.target !== document.body && !panel.contains(event.target)) return;
      if (event.target.closest('dialog, [role="dialog"], [role="menu"], [aria-expanded="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [open, onClose, panelRef]);

  const top = dock.placement === "top";
  const overlay = dock.layout === "overlay";
  return (
    <div ref={slotRef} hidden={!open} className={styles.slot} data-overlay={overlay || undefined} style={{ order: top ? -1 : 0 }}>
    <div
      ref={panelRef}
      role="region"
      aria-label={dock.label}
      data-top={top || undefined}
      className={styles.dock}
      style={{ width: `var(--dock-width, ${defaultWidth}px)` }}
      data-resizing={resizingWidth ? "width" : isResizing ? "height" : undefined}
    >
      <div className={styles.widthHandle} title={widthProps["aria-label"]} {...widthProps} />
      <div className={styles.controls}>
        <div className={styles.handle} {...separatorProps} />
        <button type="button" className={styles.close} aria-label={t("chat.close")} onClick={onClose}>×</button>
      </div>
      <div className={styles.content}>
        {status === "loading" && <div className={styles.notice} role="status">Loading…</div>}
        {status === "failed" ? (
          <div className={styles.notice} role="alert">
            Could not load card.
            <button type="button" onClick={() => setStatus("loading")}>Retry</button>
          </div>
        ) : (
          <WebCardFrame
            title={dock.label}
            loadModule={loadModule}
            props={dock.props}
            requestId={open ? dock.id : null}
            fill
            docked
            onReady={onReady}
            onAnswer={onClose}
            onMessage={(_, message) => onMessage(message)}
            onFailed={onFailed}
          />
        )}
      </div>
    </div>
    </div>
  );
}
