import { parseSesEvent } from "./ses-events";
import { isTrustedSnsUrl, parseSnsMessage, verifySnsMessage, type CertFetcher } from "./sns";
import { type WorkerDb } from "./worker";

// The part of the webhook that can be tested without a web server: verify, then act.
// Status codes: 200 handled (or deliberately ignored), 400 not a valid SNS message, 403 not genuine / not our topic,
// 500 we failed and want SNS to try again (SNS retries 5xx, not 4xx).

export async function handleSnsRequest(raw: string, o: {
  expectedTopicArn: string; db: WorkerDb; fetchCert?: CertFetcher; confirm?: (url: string) => Promise<void>;
}): Promise<{ ok: boolean; status: number }> {
  let m;
  try { m = parseSnsMessage(raw); } catch { return { ok: false, status: 400 }; }
  try { await verifySnsMessage(m, { expectedTopicArn: o.expectedTopicArn, fetchCert: o.fetchCert }); }
  catch (e) {
    console.error("[sns] rejected:", e instanceof Error ? e.message : "error");     // reason code only, never the body
    return { ok: false, status: 403 };
  }

  if (m.Type === "SubscriptionConfirmation") {
    if (!m.SubscribeURL || !isTrustedSnsUrl(m.SubscribeURL)) return { ok: false, status: 400 };
    try { await (o.confirm ?? defaultConfirm)(m.SubscribeURL); } catch { return { ok: false, status: 500 }; }
    return { ok: true, status: 200 };
  }
  if (m.Type !== "Notification") return { ok: true, status: 200 };      // UnsubscribeConfirmation: nothing to do

  let ev;
  try { ev = parseSesEvent(m.Message); } catch { return { ok: true, status: 200 }; }     // not a SES event: acknowledge, ignore
  if (!ev) return { ok: true, status: 200 };                                              // Send, DeliveryDelay, ...: not acted on
  try {
    await o.db.rpc("apply_provider_event", {
      p_kind: ev.kind, p_message_id: ev.messageId, p_recipient_tag: ev.recipientTag, p_safe: ev.safe,
    });
    return { ok: true, status: 200 };
  } catch (e) {
    console.error("[sns] could not apply event:", e instanceof Error ? e.message : "error");
    return { ok: false, status: 500 };                                   // SNS will deliver it again
  }
}

async function defaultConfirm(url: string): Promise<void> {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error("confirm_failed");
}
