import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { composeMail, type ClaimedRow } from "../../src/lib/mail/compose";
import { ConsoleProvider, FakeProvider, assertSafeMail, createProvider } from "../../src/lib/mail/provider";
import { verifyToken } from "../../src/lib/unsubscribe-token";

const KEYS = { "1": "k".repeat(40) };
const ROW: ClaimedRow = {
  recipient_id: "11111111-2222-4333-8444-555555555555", campaign_id: "c", tenant_id: "t", email: "boende@example.com", first_name: null,
  subject: "Info om <b>vattnet</b>", html: "<p>Hej</p>", text_body: "Hej",
  sender_name: 'Brf "Alfa" <x>', reply_to: "styrelsen@example.org", footer_text: "Brf Alfa\nBox 1 <script>", association_name: "Brf Testgården Alfa",
};
const OPTS = { baseUrl: "https://utskick.example.org/", keys: KEYS, fromAddress: "utskick@example.org" };

describe("composeMail", () => {
  const m = composeMail(ROW, OPTS);
  it("adds a personal unsubscribe link that verifies back to this recipient, in html, text and both headers", () => {
    const url = /https:\/\/utskick\.example\.org\/unsubscribe\/([^"<\s]+)/.exec(m.html)![0];
    expect(verifyToken(KEYS, url.split("/unsubscribe/")[1])).toBe(ROW.recipient_id);
    expect(m.text).toContain(url);
    expect(m.headers["List-Unsubscribe"]).toBe(`<${url}>`);
    expect(m.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(url).not.toContain("//unsubscribe");
  });
  it("keeps the frozen body, escapes the footer and has no scripts or tracking", () => {
    expect(m.html).toContain("<p>Hej</p>");
    expect(m.html).not.toMatch(/<script|<img|<iframe/i);
    expect(m.html).toContain("Box 1 &lt;script&gt;");
    expect(m.text).toMatch(/^Hej\n\n--\nBrf Alfa\nBox 1 <script>/);   // text is plain text, nothing to escape
  });
  it("cleans the sender name and subject so no header can be broken", () => {
    expect(m.fromName).not.toMatch(/["<>\r\n]/);
    expect(() => assertSafeMail(m)).not.toThrow();
  });
  it("refuses a base address that is not a web address", () => expect(() => composeMail(ROW, { ...OPTS, baseUrl: "javascript:alert(1)" })).toThrow());
});

describe("assertSafeMail", () => {
  const base = composeMail(ROW, OPTS);
  it("refuses line breaks anywhere a header is built and bad addresses", () => {
    for (const bad of <Record<string, unknown>[]>[{ subject: "a\r\nBcc: x@y.z" }, { to: "a@b.c\nBcc: d@e.f" }, { replyTo: "x@y.z\r\n" }, { fromName: "a\nb" },
      { headers: { "X-A": "b\r\nC: d" } }, { headers: { "X-A\n": "b" } }, { to: "no-at-sign" }, { subject: "   " }])
      expect(() => assertSafeMail({ ...base, ...bad }), JSON.stringify(bad)).toThrow();
  });
});

describe("providers", () => {
  it("ConsoleProvider writes files to the folder it was given and nothing else", async () => {
    const dir = await mkdtemp(join(tmpdir(), "outbox-"));
    const r = await new ConsoleProvider(dir).send(composeMail(ROW, OPTS));
    expect(r.ok).toBe(true);
    const files = (await readdir(dir)).sort();
    expect(files).toHaveLength(2);
    const json = JSON.parse(await readFile(join(dir, files.find((f) => f.endsWith(".json"))!), "utf8"));
    expect(json.to).toBe("boende@example.com");
    expect(json.headers["List-Unsubscribe-Post"]).toBeDefined();
  });
  it("FakeProvider can accept, reject and crash", async () => {
    const m = composeMail(ROW, OPTS);
    expect((await new FakeProvider().send(m)).ok).toBe(true);
    expect(await new FakeProvider(() => "reject").send(m)).toMatchObject({ ok: false, kind: "rejected" });
    await expect(new FakeProvider(() => "crash").send(m)).rejects.toThrow();
  });
  it("real providers are not available before milestone 5", () => {
    expect(() => createProvider("ses")).toThrow();
    expect(() => createProvider("brevo")).toThrow();
    expect(createProvider(undefined)).toBeInstanceOf(ConsoleProvider);
  });
  it("refuses the console provider in production (security audit 25 Dec)", () => {
    expect(() => createProvider(undefined, { NODE_ENV: "production" })).toThrow(/production/);
    expect(() => createProvider("console", { NODE_ENV: "production" })).toThrow(/production/);
    expect(createProvider("console", { NODE_ENV: "development" })).toBeInstanceOf(ConsoleProvider);
  });
});
