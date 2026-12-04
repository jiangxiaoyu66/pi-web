import type { CSSProperties } from "react";

export const promptOptimizeStyles = {
  actions: { display: "flex", gap: 2, flexShrink: 0, alignSelf: "flex-end" },
  button: { display: "grid", placeItems: "center", padding: 0, border: "none", borderRadius: 8, background: "transparent" },
  error: { marginTop: 6, color: "var(--text-muted)", fontSize: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
} satisfies Record<string, CSSProperties>;
