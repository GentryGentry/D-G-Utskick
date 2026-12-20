import type { SesEventKind } from "./ses-events";

// Turns one Lettermint webhook (docs: lettermint.co/docs/platform/webhooks) into the same address-free record that
// apply_provider_event takes for SES. data.recipient is dropped here: it never reaches our tables or logs (rule 3).
//   message.delivered -> delivery | message.hard_bounced -> bounce_hard | message.soft_bounced -> bounce_soft
//   message.spam_complaint -> complaint | message.failed, message.policy_rejected, message.suppressed -> reject (never delivered, no suppression)
//   everything else (created, sent, scheduled, opened, clicked, unsubscribed, suppression.*, webhook.test) -> ignored
// message.unsubscribed is ignored on purpose: with our own https unsubscribe link, unsubscribes reach our own page.

export type ParsedLettermintEvent = {
  kind: SesEventKind;
  messageId: string;
  recipientTag: string | null;
  safe: { provider: "lettermint"; eventType: string; messageId: string; timestamp?: string };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAP: Record<string, SesEventKind> = {
  "message.delivered": "delivery",
  "message.hard_bounced": "bounce_hard",
  "message.soft_bounced": "bounce_soft",
  "message.spam_complaint": "complaint",
  "message.failed": "reject",
  "message.policy_rejected": "reject",
  "message.suppressed": "reject",          // Lettermint skipped it because the address is on its suppression list: never sent
};

/** Returns null for events we do not act on. Throws only on non-JSON. */
export function parseLettermintPayload(raw: string): ParsedLettermintEvent | null {
  let j: unknown;
  try { j = JSON.parse(raw); } catch { throw new Error("lettermint_bad_json"); }
  if (!j || typeof j !== "object") return null;
  const o = j as Record<string, any>;
  const type = typeof o.event === "string" ? o.event.toLowerCase() : "";
  const kind = MAP[type];
  const d = o.data;
  if (!kind || o.test === true || !d || typeof d !== "object") return null;
  const messageId = d.message_id;
  if (typeof messageId !== "string" || messageId.length < 5 || messageId.length > 200 || /[\r\n]/.test(messageId)) return null;
  const candidates: unknown[] = [d.metadata?.recipient_id, d.tag, ...(Array.isArray(d.tags) ? d.tags : [])];
  const tag = candidates.find((t): t is string => typeof t === "string" && UUID.test(t));
  const ts = typeof o.timestamp === "string" ? o.timestamp : (typeof o.timestamp === "number" ? String(o.timestamp) : undefined);
  return { kind, messageId, recipientTag: tag ? tag.toLowerCase() : null,
    safe: { provider: "lettermint", eventType: type.slice(0, 40), messageId, ...(ts ? { timestamp: ts.slice(0, 40) } : {}) } };
}
