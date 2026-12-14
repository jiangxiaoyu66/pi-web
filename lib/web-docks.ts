import { randomUUID } from "node:crypto";
import { serializeWebCardValue } from "./web-card-json";
import { isWebCardEntry, resolveWebCardModule, type WebCardModuleRef, type WebPluginHost } from "./web-plugins";

type Dock = {
  id: string;
  module: WebCardModuleRef;
  placement: "top" | "bottom";
  layout: "overlay" | "push";
  width: number;
  label: () => string;
  props: () => unknown;
  onMessage: (message: unknown) => void;
};

/** One wrapper's live callbacks. Never remembered by cwd or shared across reloads. */
export class WebDocks {
  private readonly cards = new Map<string, Dock>();
  private unsubscribe?: () => void;

  constructor(
    private readonly host: WebPluginHost | undefined,
    private readonly commandSource: (name: string) => unknown,
  ) {}

  clear(): void {
    this.endRegistration();
    this.cards.clear();
  }

  beginRegistration(): void {
    this.clear();
    this.unsubscribe = this.host?.onDock((data) => {
      if (!data || typeof data !== "object") return;
      const { command, entry, placement, layout = "push", width = 420, label, props, onMessage } = data as Partial<Dock> & { command?: unknown; entry?: unknown };
      if (typeof command !== "string" || !command || command.startsWith("/") || !isWebCardEntry(entry)) return;
      if (placement !== "bottom" && placement !== "top") return;
      if (layout !== "push" && layout !== "overlay") return;
      if (!Number.isFinite(width) || width <= 0) return;
      if (typeof label !== "function" || typeof props !== "function" || typeof onMessage !== "function") return;
      const moduleRef = resolveWebCardModule(this.commandSource(command), entry);
      if (!moduleRef) return;
      this.cards.set(command, { id: randomUUID(), module: moduleRef, placement, layout, width, label, props, onMessage });
    });
  }

  endRegistration(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  find(id: string): Dock | undefined {
    return Array.from(this.cards.values()).find((card) => card.id === id);
  }

  list() {
    const docks = [];
    for (const [command, card] of this.cards) {
      try {
        const label = card.label();
        if (typeof label !== "string" || !serializeWebCardValue(label).ok) continue;
        const props = serializeWebCardValue(card.props());
        if (!props.ok || props.json === undefined) continue;
        docks.push({ id: card.id, command, placement: card.placement, layout: card.layout, width: card.width, label, props: JSON.parse(props.json) });
      } catch {
        // A broken extension must not hide the other commands' docks.
        console.warn("[pi-web] Failed to read dock card state");
      }
    }
    return docks;
  }
}
