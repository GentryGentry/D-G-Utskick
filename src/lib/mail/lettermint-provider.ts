import { maskEmail } from "../email";
import { assertSafeMail, type EmailProvider, type OutgoingMail, type SendResult } from "./provider";
import type { FetchLike } from "./brevo-provider";

// Lettermint (Dutch company, EU storage per their own page): POST https://api.lettermint.co/v1/send, header x-lettermint-token.
// Board notices go through a BROADCAST route (Lettermint support, 19 Dec 2026). We send one message per recipient and always
// bring our own https List-Unsubscribe header and body link, so Lettermint keeps them instead of adding its own page.
// Same promise to the worker as SES and Brevo (D-002):
//  * ok:true only when Lettermint answered 2xx AND gave us a message_id (stored on the recipient row, used to match events).
//  * ok:false kind:"rejected" only when it answered 4xx that means "nothing was sent" (not 408, not 409 idempotency conflict).
//  * Anything else (network, timeout, 5xx, 2xx without id) throws, and the worker records "unknown". Never retried.
// Not verified against a live Lettermint account yet: see docs/LEVERANSTEST-LETTERMINT.md.

const ENDPOINT = "https://api.lettermint.co/v1/send";

export class LettermintProvider implements EmailProvider {
  constructor(private token: string, private route: string = "broadcast", private fetchFn: FetchLike = fetch as unknown as FetchLike, private timeoutMs = 15000) {}

  async send(m: OutgoingMail): Promise<SendResult> {
    assertSafeMail(m);
    const fromName = m.fromName.replace(/[\r\n"\\<>]+/g, " ").replace(/\s+/g, " ").trim();
    const body = {
      from: fromName ? `${fromName} <${m.fromAddress}>` : m.fromAddress,
      to: [m.to],
      reply_to: [m.replyTo],                       // array form is an assumption, 422 here means "rejected", see test list
      subject: m.subject,
      html: m.html,
      text: m.text,
      route: this.route,
      headers: m.headers,                          // List-Unsubscribe and List-Unsubscribe-Post go here
      metadata: { recipient_id: m.recipientId },   // our recipient_id, never an address (D-003); comes back in webhooks
      tag: m.recipientId,
    };
    const res = await this.fetchFn(ENDPOINT, {
      method: "POST",
      headers: { "x-lettermint-token": this.token, "content-type": "application/json", accept: "application/json", "idempotency-key": m.recipientId },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (res.status >= 200 && res.status < 300) {
      let id: unknown;
      try { id = ((await res.json()) as { message_id?: unknown })?.message_id; } catch { throw new Error("lettermint_bad_response"); }
      if (typeof id !== "string" || !id.trim() || /[\r\n]/.test(id)) throw new Error("lettermint_no_message_id");   // accepted but unmatched: never claim "sent"
      return { ok: true, messageId: id.trim() };
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 409) {
      console.error(`[mail:lettermint] refused (${res.status}) for ${maskEmail(m.to)}`);   // masked, no body
      return { ok: false, kind: "rejected", reason: `http_${res.status}` };
    }
    throw new Error(`lettermint_http_${res.status}`);   // 5xx, 408, 409, 3xx: we do not know
  }
}

export function createLettermintProvider(env: Record<string, string | undefined>): LettermintProvider {
  if (!env.LETTERMINT_API_TOKEN) throw new Error("LETTERMINT_API_TOKEN is not set");
  const route = (env.LETTERMINT_ROUTE ?? "").trim() || "broadcast";
  if (!/^[a-z0-9_-]{1,60}$/i.test(route)) throw new Error("LETTERMINT_ROUTE is not a valid route slug");
  return new LettermintProvider(env.LETTERMINT_API_TOKEN, route);
}
