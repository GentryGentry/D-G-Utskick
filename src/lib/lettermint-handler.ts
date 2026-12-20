import { createHmac, timingSafeEqual } from "node:crypto";
import { parseLettermintPayload } from "./lettermint-events";
import { type WorkerDb } from "./worker";

// Lettermint signs webhooks (docs: lettermint.co/docs/platform/webhooks/signing):
//   X-Lettermint-Signature: t=<unix seconds>,v1=<64 lowercase hex>   v1 = HMAC-SHA256(secret, "<t>.<raw body>")
//   timestamps older or newer than 300 s are refused. The secret starts with "whsec_".
// Whether the "whsec_" prefix is part of the key is not stated; we accept either form (both need the secret).
// Status codes: 200 handled or deliberately ignored, 401 bad/missing signature, 400 not JSON, 500 we failed (Lettermint retries).

export const TOLERANCE_SECONDS = 300;

export function verifyLettermintSignature(raw: string, header: string | null, secret: string, nowSeconds: number): boolean {
  if (secret.length < 16 || !header) return false;
  const parts = header.split(",").map((p) => p.trim());
  const t = parts.find((p) => p.startsWith("t="))?.slice(2) ?? "";
  if (!/^\d{1,12}$/.test(t) || Math.abs(nowSeconds - Number(t)) > TOLERANCE_SECONDS) return false;
  const provided = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3)).filter((v) => /^[0-9a-f]{64}$/.test(v));
  if (provided.length === 0) return false;
  const keys = secret.startsWith("whsec_") ? [secret, secret.slice(6)] : [secret];
  for (const key of keys) {
    const expected = createHmac("sha256", key).update(`${t}.${raw}`).digest();
    for (const v of provided) if (timingSafeEqual(expected, Buffer.from(v, "hex"))) return true;
  }
  return false;
}

export async function handleLettermintRequest(raw: string, o: { signature: string | null; secret: string; db: WorkerDb; now?: () => number }): Promise<{ ok: boolean; status: number }> {
  const nowSeconds = Math.floor((o.now ? o.now() : Date.now()) / 1000);
  if (!verifyLettermintSignature(raw, o.signature, o.secret, nowSeconds)) return { ok: false, status: 401 };
  let ev;
  try { ev = parseLettermintPayload(raw); } catch { return { ok: false, status: 400 }; }
  if (!ev) return { ok: true, status: 200 };
  try {
    await o.db.rpc("apply_provider_event", { p_kind: ev.kind, p_message_id: ev.messageId, p_recipient_tag: ev.recipientTag, p_safe: ev.safe });
  } catch (e) {
    console.error("[lettermint] could not apply event:", e instanceof Error ? e.message : "error");   // idempotent, so a retry is safe
    return { ok: false, status: 500 };
  }
  return { ok: true, status: 200 };
}
