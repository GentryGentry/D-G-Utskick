import { maskEmail } from "../email";
import { assertSafeMail, type EmailProvider, type OutgoingMail, type SendResult } from "./provider";

// Reserve provider: Brevo transactional API (POST https://api.brevo.com/v3/smtp/email). Brevo is a French company.
// Same promise to the worker as SesProvider (D-002):
//  * ok:true only when Brevo answered 2xx AND gave us a messageId (stored on the recipient row, used to match events).
//  * ok:false kind:"rejected" only when Brevo answered with a 4xx that means "nothing was sent" (not 408).
//  * Anything else (network error, timeout, 5xx, 2xx without id) throws, and the worker records "unknown". Never retried.
// Not verified against a live Brevo account yet: see docs/LEVERANSTEST-BREVO.md.

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) =>
  Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;

const ENDPOINT = "https://api.brevo.com/v3/smtp/email";

/** Brevo's message id comes as "<abc@domain>". We store and match it without the angle brackets, on both sides. */
export function normalizeBrevoMessageId(raw: string): string {
  return raw.trim().replace(/^<+/, "").replace(/>+$/, "");
}

export class BrevoProvider implements EmailProvider {
  constructor(private apiKey: string, private fetchFn: FetchLike = fetch as unknown as FetchLike, private timeoutMs = 15000) {}

  async send(m: OutgoingMail): Promise<SendResult> {
    assertSafeMail(m);
    const fromName = m.fromName.replace(/[\r\n"\\<>]+/g, " ").replace(/\s+/g, " ").trim();
    const body = {
      sender: { email: m.fromAddress, ...(fromName ? { name: fromName } : {}) },
      to: [{ email: m.to }],
      replyTo: { email: m.replyTo },
      subject: m.subject,
      htmlContent: m.html,
      textContent: m.text,
      headers: m.headers,                         // List-Unsubscribe and List-Unsubscribe-Post go here (acceptance by Brevo: unverified)
      tags: [m.recipientId],                      // our recipient_id, never an address (D-003); comes back as "tags" in webhooks
    };
    // Network failure or timeout throws from fetch itself: left to propagate so the worker records "unknown".
    const res = await this.fetchFn(ENDPOINT, {
      method: "POST",
      headers: { "api-key": this.apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (res.status >= 200 && res.status < 300) {
      let id: unknown;
      try { id = ((await res.json()) as { messageId?: unknown })?.messageId; } catch { throw new Error("brevo_bad_response"); }
      if (typeof id !== "string" || !normalizeBrevoMessageId(id)) throw new Error("brevo_no_message_id");   // accepted but unmatched: never claim "sent"
      return { ok: true, messageId: normalizeBrevoMessageId(id) };
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 408) {
      console.error(`[mail:brevo] refused (${res.status}) for ${maskEmail(m.to)}`);   // masked, no body
      return { ok: false, kind: "rejected", reason: `http_${res.status}` };
    }
    throw new Error(`brevo_http_${res.status}`);   // 5xx, 408, 3xx: we do not know
  }
}

export function createBrevoProvider(env: Record<string, string | undefined>): BrevoProvider {
  if (!env.BREVO_API_KEY) throw new Error("BREVO_API_KEY is not set");
  return new BrevoProvider(env.BREVO_API_KEY);
}
