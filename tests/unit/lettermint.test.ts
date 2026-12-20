import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { LettermintProvider, createLettermintProvider } from "../../src/lib/mail/lettermint-provider";
import type { FetchLike } from "../../src/lib/mail/brevo-provider";
import { createProvider, type OutgoingMail } from "../../src/lib/mail/provider";
import { parseLettermintPayload } from "../../src/lib/lettermint-events";
import { handleLettermintRequest, verifyLettermintSignature } from "../../src/lib/lettermint-handler";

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

describe("LettermintProvider (fake Lettermint, no network)", () => {
  it("posts one broadcast mail with our headers, tag and idempotency key, and returns the message id", async () => {
    const f = fake(202, { message_id: "lm_abc12345", status: "pending" });
    const out = await new LettermintProvider("tok", "broadcast", f.fn).send(MAIL);
    expect(out).toEqual({ ok: true, messageId: "lm_abc12345" });
    expect(f.seen[0].url).toBe("https://api.lettermint.co/v1/send");
    expect(f.seen[0].init.headers["x-lettermint-token"]).toBe("tok");
    expect(f.seen[0].init.headers["idempotency-key"]).toBe(RID);
    const b = JSON.parse(f.seen[0].init.body);
    expect(b.from).toBe("Brf Alfa <utskick@utskick.example.org>");
    expect(b.to).toEqual(["boende@example.com"]);
    expect(b.route).toBe("broadcast");
    expect(b.headers).toEqual(MAIL.headers);
    expect(b.metadata).toEqual({ recipient_id: RID });
    expect(b.tag).toBe(RID);
  });
  it("answers 'rejected' for 4xx except 408 and 409", async () => {
    for (const s of [400, 401, 403, 422, 429]) expect(await new LettermintProvider("k", "b", fake(s).fn).send(MAIL)).toEqual({ ok: false, kind: "rejected", reason: `http_${s}` });
  });
  it("throws (worker records 'unknown') for 5xx, 408, 409, missing id and network errors", async () => {
    for (const s of [500, 503, 408, 409]) await expect(new LettermintProvider("k", "b", fake(s).fn).send(MAIL)).rejects.toThrow();
    await expect(new LettermintProvider("k", "b", fake(202, {}).fn).send(MAIL)).rejects.toThrow("lettermint_no_message_id");
    await expect(new LettermintProvider("k", "b", async () => { throw new Error("network down"); }).send(MAIL)).rejects.toThrow("network down");
  });
  it("refuses header injection before calling Lettermint", async () => {
    const f = fake(202, { message_id: "abcdef" });
    await expect(new LettermintProvider("k", "b", f.fn).send({ ...MAIL, subject: "a\r\nBcc: x@y.z" })).rejects.toThrow("unsafe_header");
    expect(f.seen).toHaveLength(0);
  });
  it("is chosen only by EMAIL_PROVIDER=lettermint; needs a token; route defaults to broadcast", () => {
    expect(createProvider("lettermint", { LETTERMINT_API_TOKEN: "t" })).toBeInstanceOf(LettermintProvider);
    expect(() => createProvider("lettermint", {})).toThrow("LETTERMINT_API_TOKEN");
    expect(() => createLettermintProvider({ LETTERMINT_API_TOKEN: "t", LETTERMINT_ROUTE: "bad route!" })).toThrow("route");
    expect(() => createProvider("ses", {})).toThrow("AWS_REGION");
    expect(createProvider(undefined, {}).constructor.name).toBe("ConsoleProvider");
  });
});

const ev = (event: string, data: Record<string, unknown> = {}) => JSON.stringify({ id: "wh_1", event, timestamp: 1766000000, test: false, data: { message_id: "lm_abc12345", recipient: "boende@example.com", metadata: { recipient_id: RID }, ...data } });

describe("Lettermint events", () => {
  it("maps the events we act on and drops the address", () => {
    const m = (e: string) => parseLettermintPayload(ev(e))?.kind;
    expect(m("message.delivered")).toBe("delivery");
    expect(m("message.hard_bounced")).toBe("bounce_hard");
    expect(m("message.soft_bounced")).toBe("bounce_soft");
    expect(m("message.spam_complaint")).toBe("complaint");
    expect(m("message.failed")).toBe("reject");
    expect(m("message.policy_rejected")).toBe("reject");
    expect(m("message.suppressed")).toBe("reject");
    const p = parseLettermintPayload(ev("message.delivered"))!;
    expect(p.messageId).toBe("lm_abc12345");
    expect(p.recipientTag).toBe(RID);
    expect(JSON.stringify(p)).not.toContain("example.com");
  });
  it("ignores everything else, test events and garbage shapes; throws only on non-JSON", () => {
    for (const e of ["message.created", "message.opened", "message.unsubscribed", "suppression.added", "webhook.test"]) expect(parseLettermintPayload(ev(e))).toBeNull();
    expect(parseLettermintPayload(JSON.stringify({ event: "message.delivered", test: true, data: { message_id: "lm_abc12345" } }))).toBeNull();
    expect(parseLettermintPayload(JSON.stringify({ event: "message.delivered", data: {} }))).toBeNull();
    expect(parseLettermintPayload("[]")).toBeNull();
    expect(() => parseLettermintPayload("nope")).toThrow();
  });
  it("falls back to tag when metadata is missing", () => {
    expect(parseLettermintPayload(ev("message.delivered", { metadata: {}, tag: RID.toUpperCase() }))?.recipientTag).toBe(RID);
  });
});

const SECRET = "whsec_0123456789abcdef0123456789abcdef";
const NOW = 1766000100;
const sign = (raw: string, t: number, key = SECRET) => `t=${t},v1=${createHmac("sha256", key).update(`${t}.${raw}`).digest("hex")}`;
function db() { const calls: any[] = []; return { calls, rpc: async (n: string, a: any) => { calls.push([n, a]); return { data: null, error: null }; } } as any; }

describe("Lettermint webhook signature and handler", () => {
  const raw = ev("message.hard_bounced");
  it("accepts a good signature, with or without the whsec_ prefix in the key", () => {
    expect(verifyLettermintSignature(raw, sign(raw, NOW), SECRET, NOW)).toBe(true);
    expect(verifyLettermintSignature(raw, sign(raw, NOW, SECRET.slice(6)), SECRET, NOW)).toBe(true);
  });
  it("refuses a wrong secret, changed body, old timestamp, missing or malformed header", () => {
    expect(verifyLettermintSignature(raw, sign(raw, NOW, "x".repeat(40)), SECRET, NOW)).toBe(false);
    expect(verifyLettermintSignature(raw + " ", sign(raw, NOW), SECRET, NOW)).toBe(false);
    expect(verifyLettermintSignature(raw, sign(raw, NOW - 301), SECRET, NOW)).toBe(false);
    expect(verifyLettermintSignature(raw, sign(raw, NOW + 301), SECRET, NOW)).toBe(false);
    expect(verifyLettermintSignature(raw, null, SECRET, NOW)).toBe(false);
    expect(verifyLettermintSignature(raw, "t=1,v1=zz", SECRET, NOW)).toBe(false);
    expect(verifyLettermintSignature(raw, sign(raw, NOW), "short", NOW)).toBe(false);
  });
  it("401 without a valid signature and no database call; 200 and one call with one", async () => {
    const d = db();
    expect(await handleLettermintRequest(raw, { signature: "t=1,v1=" + "0".repeat(64), secret: SECRET, db: d, now: () => NOW * 1000 })).toEqual({ ok: false, status: 401 });
    expect(d.calls).toHaveLength(0);
    expect(await handleLettermintRequest(raw, { signature: sign(raw, NOW), secret: SECRET, db: d, now: () => NOW * 1000 })).toEqual({ ok: true, status: 200 });
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0][1]).toMatchObject({ p_kind: "bounce_hard", p_message_id: "lm_abc12345", p_recipient_tag: RID });
    expect(JSON.stringify(d.calls)).not.toContain("example.com");
  });
  it("200 for ignored events, 400 for non-JSON (signed), 500 when the database call fails", async () => {
    const d = db();
    const ign = ev("message.opened");
    expect(await handleLettermintRequest(ign, { signature: sign(ign, NOW), secret: SECRET, db: d, now: () => NOW * 1000 })).toEqual({ ok: true, status: 200 });
    expect(d.calls).toHaveLength(0);
    expect((await handleLettermintRequest("nope", { signature: sign("nope", NOW), secret: SECRET, db: d, now: () => NOW * 1000 })).status).toBe(400);
    const bad = { rpc: async () => { throw new Error("db down"); } } as any;
    expect((await handleLettermintRequest(raw, { signature: sign(raw, NOW), secret: SECRET, db: bad, now: () => NOW * 1000 })).status).toBe(500);
  });
});
