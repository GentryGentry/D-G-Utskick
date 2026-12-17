import { normalizeBrevoMessageId } from "./mail/brevo-provider";
import type { SesEventKind } from "./ses-events";

// Turns one Brevo transactional webhook object into the same small, address-free record that apply_provider_event takes
// for SES. The "email" field in Brevo's payload is dropped here: it never reaches our tables or logs (rule 3).
// Mapping (Brevo names from developers.brevo.com/docs/transactional-webhooks):
//   delivered -> delivery | hard_bounce -> bounce_hard | soft_bounce -> bounce_soft | spam -> complaint
//   blocked, invalid_email -> reject (Brevo did not send) | everything else (deferred, opened, clicked, unsubscribed, error...) -> ignored

export type ParsedBrevoEvent = {
  kind: SesEventKind;
  messageId: string;
  recipientTag: string | null;
  safe: { provider: "brevo"; eventType: string; messageId: string; timestamp?: string };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAP: Record<string, SesEventKind> = {
  delivered: "delivery", hard_bounce: "bounce_hard", hardbounce: "bounce_hard", soft_bounce: "bounce_soft", softbounce: "bounce_soft",
  spam: "complaint", complaint: "complaint", blocked: "reject", invalid_email: "reject", invalid: "reject",
};

/** Accepts one event object or an array of them. Returns only the events we act on. Throws only on non-JSON. */
export function parseBrevoPayload(raw: string): ParsedBrevoEvent[] {
  let j: unknown;
  try { j = JSON.parse(raw); } catch { throw new Error("brevo_bad_json"); }
  const items = Array.isArray(j) ? j : [j];
  const out: ParsedBrevoEvent[] = [];
  for (const it of items.slice(0, 100)) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    const type = typeof o.event === "string" ? o.event.toLowerCase() : "";
    const kind = MAP[type];
    const idRaw = o["message-id"];
    if (!kind || typeof idRaw !== "string") continue;
    const messageId = normalizeBrevoMessageId(idRaw);
    if (messageId.length < 5 || messageId.length > 200 || /[\r\n]/.test(messageId)) continue;
    const tags = Array.isArray(o.tags) ? o.tags : (typeof o.tag === "string" ? [o.tag] : []);
    const tag = tags.find((t): t is string => typeof t === "string" && UUID.test(t));
    const ts = typeof o.date === "string" ? o.date : (typeof o.ts_event === "number" ? String(o.ts_event) : undefined);
    out.push({ kind, messageId, recipientTag: tag ? tag.toLowerCase() : null,
      safe: { provider: "brevo", eventType: type.slice(0, 40), messageId, ...(ts ? { timestamp: ts.slice(0, 40) } : {}) } });
  }
  return out;
}
