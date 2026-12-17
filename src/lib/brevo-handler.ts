import { timingSafeEqual } from "node:crypto";
import { parseBrevoPayload } from "./brevo-events";
import { type WorkerDb } from "./worker";

// Brevo has NO request signature. What it offers (developers.brevo.com/docs/secured-webhooks): a bearer token or custom
// headers set when the webhook is created through the API, basic auth in the URL, and an IP allowlist.
// We require the bearer token (BREVO_WEBHOOK_TOKEN) and compare it in constant time. IP filtering is NOT done in code.
// Status codes: 200 handled or deliberately ignored, 401 wrong/missing token, 400 not JSON, 500 we failed (Brevo retries).

function tokenOk(header: string | null, expected: string): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? "");
  if (!m) return false;
  const a = Buffer.from(m[1]), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleBrevoRequest(raw: string, o: { authorization: string | null; expectedToken: string; db: WorkerDb }): Promise<{ ok: boolean; status: number }> {
  if (o.expectedToken.length < 24 || !tokenOk(o.authorization, o.expectedToken)) return { ok: false, status: 401 };
  let events;
  try { events = parseBrevoPayload(raw); } catch { return { ok: false, status: 400 }; }
  let failed = false;
  for (const ev of events) {
    try {
      await o.db.rpc("apply_provider_event", { p_kind: ev.kind, p_message_id: ev.messageId, p_recipient_tag: ev.recipientTag, p_safe: ev.safe });
    } catch (e) {
      failed = true;
      console.error("[brevo] could not apply event:", e instanceof Error ? e.message : "error");   // idempotent, so a retry is safe
    }
  }
  return failed ? { ok: false, status: 500 } : { ok: true, status: 200 };
}
