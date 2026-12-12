// Turns the JSON that SES publishes through SNS into the small, address-free record the database function takes.
// SES event publishing (configuration set -> SNS) uses "eventType"; classic notifications use "notificationType".
// Both are read. Email addresses in the payload are dropped here: they never reach our tables or our logs (rule 3).

export type SesEventKind = "delivery" | "bounce_hard" | "bounce_soft" | "complaint" | "reject";

export type ParsedSesEvent = {
  kind: SesEventKind;
  messageId: string;
  recipientTag: string | null;           // our recipient_id tag, a second way to match
  /** What is stored in provider_events.raw_payload: no addresses, no headers, no bodies. */
  safe: { eventType: string; messageId: string; bounceType?: string; bounceSubType?: string; complaintFeedbackType?: string; timestamp?: string };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Returns null for events we do not act on (Send, DeliveryDelay, Open, Click, ...). Throws only on garbage. */
export function parseSesEvent(message: string): ParsedSesEvent | null {
  let j: unknown;
  try { j = JSON.parse(message); } catch { throw new Error("ses_bad_json"); }
  if (!j || typeof j !== "object") throw new Error("ses_bad_shape");
  const o = j as Record<string, any>;
  const type: unknown = o.eventType ?? o.notificationType;
  const messageId: unknown = o.mail?.messageId;
  if (typeof type !== "string" || typeof messageId !== "string" || messageId.length < 5 || messageId.length > 200 || /[\r\n]/.test(messageId)) return null;

  const tagRaw = o.mail?.tags?.recipient_id;
  const tag = Array.isArray(tagRaw) ? tagRaw[0] : tagRaw;
  const recipientTag = typeof tag === "string" && UUID.test(tag) ? tag.toLowerCase() : null;
  const base = { eventType: type, messageId, timestamp: typeof o.mail?.timestamp === "string" ? o.mail.timestamp : undefined };

  if (type === "Delivery") return { kind: "delivery", messageId, recipientTag, safe: base };
  if (type === "Reject") return { kind: "reject", messageId, recipientTag, safe: base };
  if (type === "Bounce") {
    const bt = String(o.bounce?.bounceType ?? "");
    // Permanent and Undetermined both stop all further mail: a wrong "stop" costs one reader, a wrong "go" costs our reputation.
    const kind: SesEventKind = bt === "Transient" ? "bounce_soft" : "bounce_hard";
    return { kind, messageId, recipientTag, safe: { ...base, bounceType: bt.slice(0, 40), bounceSubType: String(o.bounce?.bounceSubType ?? "").slice(0, 60) } };
  }
  if (type === "Complaint") {
    return { kind: "complaint", messageId, recipientTag, safe: { ...base, complaintFeedbackType: String(o.complaint?.complaintFeedbackType ?? "").slice(0, 40) } };
  }
  return null;
}
