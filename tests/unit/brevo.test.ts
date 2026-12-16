import { describe, expect, it } from "vitest";
import { BrevoProvider, createBrevoProvider, normalizeBrevoMessageId, type FetchLike } from "../../src/lib/mail/brevo-provider";
import { createProvider, type OutgoingMail } from "../../src/lib/mail/provider";
import { parseBrevoPayload } from "../../src/lib/brevo-events";
import { handleBrevoRequest } from "../../src/lib/brevo-handler";

const RID = "11111111-2222-4333-8444-555555555555";
const MAIL: OutgoingMail = {
  recipientId: RID, to: "boende@example.com", fromName: 'Brf "Alfa"', fromAddress: "utskick@utskick.example.org",
  replyTo: "styrelsen@example.org", subject: "Hej", html: "<p>Hej</p>", text: "Hej",
  headers: { "List-Unsubscribe": "<https://u.example.org/unsubscribe/x>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
};
function fake(status: number, json: unknown = {}) {
  const seen: { url: string; init: Parameters<FetchLike>[1] }[] = [];
  const fn: FetchLike = async (url, init) => { seen.push({ url, init }); return { status, ok: status < 300, json: async () => json }; };
  return { seen, fn };
}

describe("BrevoProvider (fake Brevo, no network)", () => {
  it("posts one mail with headers, reply-to and our tag, and returns the message id without angle brackets", async () => {
    const f = fake(201, { messageId: "<201798300811.5787683@relay.example.com>" });
    const out = await new BrevoProvider("test-key", f.fn).send(MAIL);
    expect(out).toEqual({ ok: true, messageId: "201798300811.5787683@relay.example.com" });
    expect(f.seen[0].url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(f.seen[0].init.headers["api-key"]).toBe("test-key");
    const b = JSON.parse(f.seen[0].init.body);
    expect(b.sender).toEqual({ email: "utskick@utskick.example.org", name: "Brf Alfa" });
    expect(b.to).toEqual([{ email: "boende@example.com" }]);
    expect(b.replyTo).toEqual({ email: "styrelsen@example.org" });
    expect(b.tags).toEqual([RID]);
    expect(b.headers).toEqual(MAIL.headers);
    expect(b.htmlContent).toBe("<p>Hej</p>");
    expect(b.textContent).toBe("Hej");
  });
  it("answers 'rejected' for 4xx (nothing sent), including 429", async () => {
    for (const s of [400, 401, 402, 403, 404, 422, 429]) {
      expect(await new BrevoProvider("k", fake(s).fn).send(MAIL)).toEqual({ ok: false, kind: "rejected", reason: `http_${s}` });
    }
  });
  it("throws (worker records 'unknown') for 5xx, 408, missing id, bad JSON and network errors", async () => {
    for (const s of [500, 502, 503, 408]) await expect(new BrevoProvider("k", fake(s).fn).send(MAIL)).rejects.toThrow();
    await expect(new BrevoProvider("k", fake(201, {}).fn).send(MAIL)).rejects.toThrow("brevo_no_message_id");
    await expect(new BrevoProvider("k", fake(201, { messageId: "<>" }).fn).send(MAIL)).rejects.toThrow();
    await expect(new BrevoProvider("k", async () => { throw new Error("network down"); }).send(MAIL)).rejects.toThrow("network down");
    await expect(new BrevoProvider("k", async () => ({ status: 201, ok: true, json: async () => { throw new Error("x"); } })).send(MAIL)).rejects.toThrow("brevo_bad_response");
  });
  it("refuses header injection before calling Brevo", async () => {
    const f = fake(201, { messageId: "<a@b.c>" });
    await expect(new BrevoProvider("k", f.fn).send({ ...MAIL, subject: "a\r\nBcc: x@y.z" })).rejects.toThrow("unsafe_header");
    expect(f.seen).toHaveLength(0);
  });
  it("is chosen only by EMAIL_PROVIDER=brevo and needs an API key; ses/console/default are untouched", () => {
    expect(createProvider("brevo", { BREVO_API_KEY: "k" })).toBeInstanceOf(BrevoProvider);
    expect(() => createProvider("brevo", {})).toThrow("BREVO_API_KEY");
    expect(() => createBrevoProvider({})).toThrow();
    expect(() => createProvider("nonsense", {})).toThrow("not available");
    expect(() => createProvider("ses", {})).toThrow("AWS_REGION");      // same behaviour as before
    expect(createProvider(undefined, {}).constructor.name).toBe("ConsoleProvider");
  });
  it("normalizes ids", () => { expect(normalizeBrevoMessageId(" <a@b> ")).toBe("a@b"); expect(normalizeBrevoMessageId("a@b")).toBe("a@b"); });
});

const ev = (event: string, extra: Record<string, unknown> = {}) =>
  ({ event, email: "boende@example.com", "message-id": "<abc123.456@relay.example.com>", tags: [RID], ts_event: 1700000000, ...extra });

describe("parseBrevoPayload", () => {
  it("maps Brevo events to our kinds, drops the address, matches tag and id", () => {
    const k = (e: string) => parseBrevoPayload(JSON.stringify(ev(e)))[0]?.kind;
    expect(k("delivered")).toBe("delivery");
    expect(k("hard_bounce")).toBe("bounce_hard");
    expect(k("soft_bounce")).toBe("bounce_soft");
    expect(k("spam")).toBe("complaint");
    expect(k("blocked")).toBe("reject");
    expect(k("invalid_email")).toBe("reject");
    for (const e of ["deferred", "opened", "unique_opened", "click", "unsubscribed", "error", "request"]) expect(k(e)).toBeUndefined();
    const [p] = parseBrevoPayload(JSON.stringify(ev("hard_bounce", { reason: "mailbox full boende@example.com" })));
    expect(p.messageId).toBe("abc123.456@relay.example.com");
    expect(p.recipientTag).toBe(RID);
    expect(JSON.stringify(p)).not.toMatch(/boende|reason/);
    expect(p.safe.provider).toBe("brevo");
  });
  it("accepts arrays, ignores junk, rejects non-JSON, ignores non-UUID tags", () => {
    expect(parseBrevoPayload(JSON.stringify([ev("delivered"), { event: "spam" }, 5, null]))).toHaveLength(1);
    expect(parseBrevoPayload(JSON.stringify(ev("delivered", { tags: ["newsletter"] })))[0].recipientTag).toBeNull();
    expect(() => parseBrevoPayload("not json")).toThrow();
    expect(parseBrevoPayload(JSON.stringify(ev("delivered", { "message-id": "<a\nb@c>" })))).toEqual([]);
  });
});

describe("handleBrevoRequest", () => {
  const TOKEN = "x".repeat(32);
  function db(fail = false) {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    return { calls, rpc: async (fn: string, args?: Record<string, unknown>) => { calls.push({ fn, args: args ?? {} }); if (fail) throw new Error("db down"); return undefined as never; } };
  }
  const run = (body: string, auth: string | null, d = db()) => handleBrevoRequest(body, { authorization: auth, expectedToken: TOKEN, db: d });
  it("applies a hard bounce through the same database function as SES", async () => {
    const d = db();
    expect(await run(JSON.stringify(ev("hard_bounce")), `Bearer ${TOKEN}`, d)).toEqual({ ok: true, status: 200 });
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0].fn).toBe("apply_provider_event");
    expect(d.calls[0].args).toMatchObject({ p_kind: "bounce_hard", p_message_id: "abc123.456@relay.example.com", p_recipient_tag: RID });
  });
  it("complaint (spam) is applied", async () => {
    const d = db(); await run(JSON.stringify(ev("spam")), `Bearer ${TOKEN}`, d);
    expect(d.calls[0].args.p_kind).toBe("complaint");
  });
  it("401 and nothing touched for missing, wrong, differently-cased or wrong-scheme tokens, and for a too-short configured token", async () => {
    for (const a of [null, "", "Bearer wrong", `bearer ${TOKEN}`, `Basic ${TOKEN}`, TOKEN, `Bearer ${TOKEN}x`]) {
      const d = db(); expect((await run(JSON.stringify(ev("hard_bounce")), a, d)).status).toBe(401); expect(d.calls).toHaveLength(0);
    }
    const d = db();
    expect((await handleBrevoRequest("{}", { authorization: "Bearer short", expectedToken: "short", db: d })).status).toBe(401);
  });
  it("400 for non-JSON, 200 and no call for events we ignore, 500 when the database fails (so Brevo retries)", async () => {
    expect((await run("nope", `Bearer ${TOKEN}`)).status).toBe(400);
    const d = db(); expect((await run(JSON.stringify(ev("opened")), `Bearer ${TOKEN}`, d)).status).toBe(200); expect(d.calls).toHaveLength(0);
    expect((await run(JSON.stringify(ev("spam")), `Bearer ${TOKEN}`, db(true))).status).toBe(500);
  });
});
