import { describe, expect, it } from "vitest";
import { SendEmailCommand } from "@aws-sdk/client-sesv2";
import { SesProvider, createSesProvider, formatFrom } from "../../src/lib/mail/ses-provider";
import { createProvider, type OutgoingMail } from "../../src/lib/mail/provider";

const MAIL: OutgoingMail = {
  recipientId: "11111111-2222-4333-8444-555555555555", to: "boende@example.com", fromName: "Brf Alfa", fromAddress: "utskick@utskick.example.org",
  replyTo: "styrelsen@example.org", subject: "Hej", html: "<p>Hej</p>", text: "Hej",
  headers: { "List-Unsubscribe": "<https://u.example.org/unsubscribe/x>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
};
const named = (name: string) => Object.assign(new Error("x"), { name });
function client(fn: (c: SendEmailCommand) => Promise<{ MessageId?: string }>) {
  const seen: SendEmailCommand[] = [];
  return { seen, send: async (c: SendEmailCommand) => { seen.push(c); return fn(c); } };
}

describe("SesProvider", () => {
  it("sends one mail with headers, reply-to, our tag and the configuration set, and returns SES's message id", async () => {
    const c = client(async () => ({ MessageId: "0100018c-aaaa-bbbb" }));
    const out = await new SesProvider(c, { configurationSet: "dg-utskick" }).send(MAIL);
    expect(out).toEqual({ ok: true, messageId: "0100018c-aaaa-bbbb" });
    const i = c.seen[0].input;
    expect(i.FromEmailAddress).toBe('"Brf Alfa" <utskick@utskick.example.org>');
    expect(i.Destination?.ToAddresses).toEqual(["boende@example.com"]);
    expect(i.ReplyToAddresses).toEqual(["styrelsen@example.org"]);
    expect(i.ConfigurationSetName).toBe("dg-utskick");
    expect(i.EmailTags).toEqual([{ Name: "recipient_id", Value: MAIL.recipientId }]);
    expect(i.Content?.Simple?.Headers).toEqual([
      { Name: "List-Unsubscribe", Value: "<https://u.example.org/unsubscribe/x>" },
      { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" }]);
    expect(i.Content?.Simple?.Body?.Html?.Data).toBe("<p>Hej</p>");
    expect(i.Content?.Simple?.Body?.Text?.Data).toBe("Hej");
  });
  it("answers 'rejected' only for errors where SES refused before sending", async () => {
    for (const name of ["MessageRejected", "MailFromDomainNotVerifiedException", "AccountSuspendedException", "SendingPausedException", "TooManyRequestsException"]) {
      const out = await new SesProvider(client(async () => { throw named(name); }), {}).send(MAIL);
      expect(out).toEqual({ ok: false, kind: "rejected", reason: name });
    }
  });
  it("throws (the worker then records 'unknown') for anything it cannot be sure about", async () => {
    for (const name of ["TimeoutError", "Error", "InternalServerError", "NetworkingError"]) {
      await expect(new SesProvider(client(async () => { throw named(name); }), {}).send(MAIL)).rejects.toThrow();
    }
  });
  it("never claims 'sent' without a message id", async () => {
    await expect(new SesProvider(client(async () => ({})), {}).send(MAIL)).rejects.toThrow();
  });
  it("refuses unsafe headers before talking to SES", async () => {
    const c = client(async () => ({ MessageId: "x" }));
    await expect(new SesProvider(c, {}).send({ ...MAIL, subject: "a\r\nBcc: x@example.com" })).rejects.toThrow("unsafe_header");
    expect(c.seen).toHaveLength(0);
  });
  it("formatFrom removes anything that could break out of the display name", () => {
    expect(formatFrom('Brf "Alfa" <x>\r\nBcc: y', "a@b.se")).toBe('"Brf Alfa x Bcc: y" <a@b.se>');
    expect(formatFrom("", "a@b.se")).toBe("a@b.se");
  });
});

describe("createProvider('ses')", () => {
  it("needs an EU region and credentials, and the console stays the default", () => {
    expect(() => createSesProvider({})).toThrow("AWS_REGION");
    expect(() => createSesProvider({ AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b" })).toThrow("EU");
    expect(() => createSesProvider({ AWS_REGION: "eu-north-1" })).toThrow("credentials");
    expect(createSesProvider({ AWS_REGION: "eu-north-1", AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b" })).toBeInstanceOf(SesProvider);
    expect(createProvider("ses", { AWS_REGION: "eu-north-1", AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b" })).toBeInstanceOf(SesProvider);
    expect(() => createProvider("nope")).toThrow();
  });
});
