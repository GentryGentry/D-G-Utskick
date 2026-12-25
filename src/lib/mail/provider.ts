import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { maskEmail } from "../email";
import { createSesProvider } from "./ses-provider";
import { createBrevoProvider } from "./brevo-provider";
import { createLettermintProvider } from "./lettermint-provider";

// The only thing the worker knows about sending. SES and Brevo come later (M5, M6) behind the same interface.

export type OutgoingMail = {
  recipientId: string;          // tag for matching later events to the row, never an address (D-003)
  to: string;
  fromName: string;
  fromAddress: string;
  replyTo: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
};

/** ok: the provider accepted it. rejected: the provider refused it before sending, so nothing went out.
 *  Anything else (a thrown error, a timeout) means we do NOT know, and the worker records "unknown" (D-002). */
export type SendResult = { ok: true; messageId: string } | { ok: false; kind: "rejected"; reason: string };

export interface EmailProvider {
  send(mail: OutgoingMail): Promise<SendResult>;
}

const CRLF = /[\r\n\u0000]/;
/** Header injection guard (ARCHITECTURE section 5). Every value that ends up in a header must be one line. */
export function assertSafeMail(m: OutgoingMail): void {
  const single = [m.to, m.fromName, m.fromAddress, m.replyTo, m.subject, m.recipientId, ...Object.keys(m.headers), ...Object.values(m.headers)];
  if (single.some((v) => CRLF.test(v))) throw new Error("unsafe_header");
  if (!/^[^@\s<>]+@[^@\s<>]+$/.test(m.to) || !/^[^@\s<>]+@[^@\s<>]+$/.test(m.fromAddress) || !/^[^@\s<>]+@[^@\s<>]+$/.test(m.replyTo)) throw new Error("bad_address");
  if (!m.subject.trim()) throw new Error("empty_subject");
}

/** Development provider: writes each mail to a folder on this computer, never to the internet. */
export class ConsoleProvider implements EmailProvider {
  constructor(private dir: string = join(process.cwd(), ".outbox")) {}
  async send(m: OutgoingMail): Promise<SendResult> {
    assertSafeMail(m);
    await mkdir(this.dir, { recursive: true });
    const base = join(this.dir, `${Date.now()}-${m.recipientId}`);
    await writeFile(`${base}.json`, JSON.stringify({ to: m.to, from: `${m.fromName} <${m.fromAddress}>`, replyTo: m.replyTo, subject: m.subject, headers: m.headers, text: m.text }, null, 2));
    await writeFile(`${base}.html`, m.html);
    console.log(`[mail:console] ${maskEmail(m.to)} "${m.subject.slice(0, 40)}"`);   // hard rule 3: masked
    return { ok: true, messageId: `console-${m.recipientId}` };
  }
}

/** For tests: remembers every mail, and can be told to refuse or crash for chosen recipients. */
export class FakeProvider implements EmailProvider {
  sent: OutgoingMail[] = [];
  constructor(private behave: (m: OutgoingMail) => "ok" | "reject" | "crash" = () => "ok") {}
  async send(m: OutgoingMail): Promise<SendResult> {
    assertSafeMail(m);
    const b = this.behave(m);
    if (b === "crash") throw new Error("network down");
    if (b === "reject") return { ok: false, kind: "rejected", reason: "fake rejection" };
    this.sent.push(m);
    return { ok: true, messageId: `fake-${this.sent.length}` };
  }
}

export function createProvider(name: string | undefined, env: Record<string, string | undefined> = process.env): EmailProvider {
  if (!name || name === "console") {
    // The console provider only writes mails to a local folder and reports them as sent. In production that would
    // mark a whole campaign as sent without anyone receiving anything (security audit 25 Dec 2026).
    if (env.NODE_ENV === "production") throw new Error("EMAIL_PROVIDER must be set to a real provider in production");
    return new ConsoleProvider();
  }
  if (name === "ses") return createSesProvider(env);
  if (name === "brevo") return createBrevoProvider(env);
  if (name === "lettermint") return createLettermintProvider(env);
  throw new Error(`EMAIL_PROVIDER "${name}" is not available`);
}
