import { beforeEach, describe, expect, it, vi } from "vitest";
import { createToken } from "../../src/lib/unsubscribe-token";

const rpc = vi.fn(async () => null);
vi.mock("../../src/lib/supabase/service", () => ({ createServiceDb: () => ({ rpc }) }));
vi.mock("../../src/lib/worker", () => ({ runWorkerOnce: vi.fn(async () => ({ sent: 0 })) }));

const KEYS = '{"1":"' + "k".repeat(40) + '"}';
const ID = "11111111-2222-4333-8444-555555555555";
const tok = () => createToken({ "1": "k".repeat(40) }, ID);
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });

beforeEach(() => { rpc.mockClear(); process.env.UNSUBSCRIBE_HMAC_KEYS = KEYS; });

describe("/unsubscribe/[token]", async () => {
  const { GET, POST } = await import("../../src/app/unsubscribe/[token]/route");
  const req = (m: string) => new Request("https://x.example/unsubscribe/t", { method: m }) as never;

  it("GET only shows a page and never unsubscribes, even with a valid link (link scanners)", async () => {
    const r = await GET();
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Avregistrera mig");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("POST with a valid link unsubscribes that recipient", async () => {
    const r = await POST(req("POST"), ctx(tok()));
    expect(r.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("unsubscribe_by_recipient", { p_recipient: ID });
  });
  it("POST with a forged, broken or empty link does nothing and answers exactly like a valid one", async () => {
    const good = await (await POST(req("POST"), ctx(tok()))).text();
    rpc.mockClear();
    for (const bad of ["", "x", tok().slice(0, -3) + "AAA", `1.${ID}.AAAA`]) {
      const r = await POST(req("POST"), ctx(bad));
      expect(r.status).toBe(200);
      expect(await r.text()).toBe(good);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("sends privacy headers: no caching, no indexing, no referrer, no scripts allowed", async () => {
    const r = await GET();
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-robots-tag")).toMatch(/noindex/);
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("content-security-policy")).toMatch(/default-src 'none'/);
  });
  it("a database failure gives a retry message, not a false 'done'", async () => {
    rpc.mockRejectedValueOnce(new Error("db down"));
    const r = await POST(req("POST"), ctx(tok()));
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain("Klart");
  });
});

describe("/api/worker", async () => {
  const { POST } = await import("../../src/app/api/worker/route");
  const call = (auth?: string) => POST(new Request("https://x.example/api/worker", { method: "POST", headers: auth ? { authorization: auth } : {} }) as never);
  const SECRET = "s".repeat(40);

  it("refuses without the shared secret, with a wrong one, and when no secret is configured or it is too short", async () => {
    delete process.env.WORKER_SHARED_SECRET;
    expect((await call(`Bearer ${SECRET}`)).status).toBe(500);
    process.env.WORKER_SHARED_SECRET = "short";
    expect((await call("Bearer short")).status).toBe(500);
    process.env.WORKER_SHARED_SECRET = SECRET;
    expect((await call()).status).toBe(401);
    expect((await call("Bearer nope")).status).toBe(401);
    expect((await call(`Bearer ${SECRET}x`)).status).toBe(401);
    expect((await call(SECRET)).status).toBe(401);   // must be a Bearer header
  });
  it("runs with the right secret and answers counts only", async () => {
    process.env.WORKER_SHARED_SECRET = SECRET;
    process.env.APP_BASE_URL = "https://x.example";
    process.env.EMAIL_FROM_ADDRESS = "u@example.org";
    process.env.EMAIL_PROVIDER = "console";
    const r = await call(`Bearer ${SECRET}`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ sent: 0 });
  });
  it("refuses to run with a real provider name before milestone 5", async () => {
    process.env.WORKER_SHARED_SECRET = SECRET;
    process.env.EMAIL_PROVIDER = "ses";
    expect((await call(`Bearer ${SECRET}`)).status).toBe(500);
  });
});
