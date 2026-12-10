// Miro fork: keep the official v1 protocol, but allow 128 Ki UTF-16 code units
// of serialized JSON payload (not transport envelope or UTF-8 bytes).
export const WEB_CARD_MAX_MESSAGE_CHARS = 128 * 1024;

export function serializeWebCardValue(value: unknown): { ok: true; json: string | undefined } | { ok: false } {
  try {
    const json = JSON.stringify(value);
    return json === undefined || json.length <= WEB_CARD_MAX_MESSAGE_CHARS ? { ok: true, json } : { ok: false };
  } catch {
    return { ok: false };
  }
}
