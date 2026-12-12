import { SESv2Client, SendEmailCommand, type SendEmailCommandInput } from "@aws-sdk/client-sesv2";
import { maskEmail } from "../email";
import { assertSafeMail, type EmailProvider, type OutgoingMail, type SendResult } from "./provider";

// Real sending through Amazon SES v2 in eu-north-1 (D-005, milestone 5). Nothing else in the app knows about AWS.
//
// What the worker needs from this class (D-002):
//  * ok:true only when SES accepted the mail and gave us its MessageId (stored on the recipient row, used to match
//    bounce/complaint/delivery events from SNS later).
//  * ok:false kind:"rejected" only when we KNOW nothing went out (SES refused the request).
//  * Anything else (network error, timeout, unknown error) throws, and the worker records "unknown". Never retried.

export interface SesLikeClient { send(command: SendEmailCommand): Promise<{ MessageId?: string }>; }

/** Errors where SES says no before anything is sent. Everything not listed here is treated as "we do not know". */
const REFUSED = new Set([
  "MessageRejected", "MailFromDomainNotVerifiedException", "AccountSuspendedException", "SendingPausedException",
  "NotFoundException", "BadRequestException", "LimitExceededException", "TooManyRequestsException",
]);

/** "Name" <address>, with anything that could break out of the display name removed. */
export function formatFrom(name: string, address: string): string {
  const safe = name.replace(/[\r\n"\\<>]+/g, " ").replace(/\s+/g, " ").trim();
  return safe ? `"${safe}" <${address}>` : address;
}

export class SesProvider implements EmailProvider {
  constructor(private client: SesLikeClient, private opts: { configurationSet?: string }) {}

  async send(m: OutgoingMail): Promise<SendResult> {
    assertSafeMail(m);
    const input: SendEmailCommandInput = {
      FromEmailAddress: formatFrom(m.fromName, m.fromAddress),
      Destination: { ToAddresses: [m.to] },
      ReplyToAddresses: [m.replyTo],
      Content: {
        Simple: {
          Subject: { Data: m.subject, Charset: "UTF-8" },
          Body: { Html: { Data: m.html, Charset: "UTF-8" }, Text: { Data: m.text, Charset: "UTF-8" } },
          Headers: Object.entries(m.headers).map(([Name, Value]) => ({ Name, Value })),
        },
      },
      // The id of the recipient row, never an address (D-003). A second way to match events, next to the MessageId.
      EmailTags: [{ Name: "recipient_id", Value: m.recipientId }],
      ...(this.opts.configurationSet ? { ConfigurationSetName: this.opts.configurationSet } : {}),
    };
    try {
      const out = await this.client.send(new SendEmailCommand(input));
      if (!out.MessageId) throw new Error("no_message_id");        // accepted but unmatched: do not claim "sent"
      return { ok: true, messageId: out.MessageId };
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      if (REFUSED.has(name)) {
        console.error(`[mail:ses] refused (${name}) for ${maskEmail(m.to)}`);   // masked, never the address itself
        return { ok: false, kind: "rejected", reason: name };
      }
      throw e;
    }
  }
}

export function createSesProvider(env: Record<string, string | undefined>): SesProvider {
  const region = env.AWS_REGION;
  if (!region) throw new Error("AWS_REGION is not set");
  if (!region.startsWith("eu-")) throw new Error("AWS_REGION must be an EU region (hard rule 5)");
  if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) throw new Error("AWS credentials are not set");
  return new SesProvider(new SESv2Client({ region }), { configurationSet: env.SES_CONFIGURATION_SET || undefined });
}
