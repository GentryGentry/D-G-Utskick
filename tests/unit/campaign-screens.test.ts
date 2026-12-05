// The M4 screens and actions, run as they are with a pretend database. What the pretend database says is decided per test.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); },
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
}));

type Rpc = (name: string, args: Record<string, unknown>) => { data?: unknown; error?: { message: string } | null };
const world: { role: "sender" | "board_viewer" | "dg_admin"; tables: Record<string, unknown>; rpc: Rpc; calls: { name: string; args: Record<string, unknown> }[] } =
  { role: "sender", tables: {}, rpc: () => ({ data: null }), calls: [] };

function builder(table: string) {
  const b: any = {
    select: () => b, eq: () => b, order: () => b, limit: () => b,
    maybeSingle: async () => ({ data: world.tables[table] ?? null }),
    then: (res: (v: unknown) => unknown) => res({ data: world.tables[table] ?? null, error: null }),
  };
  return b;
}
const supabase = {
  from: builder,
  rpc: async (name: string, args: Record<string, unknown>) => { world.calls.push({ name, args }); const r = world.rpc(name, args); return { data: r.data ?? null, error: r.error ?? null }; },
};
vi.mock("@/lib/auth", () => ({ requireFullAuth: async () => ({ supabase, user: { id: "u1" } }) }));
vi.mock("@/lib/tenant", async () => {
  const { canManage } = await import("@/lib/roles");
  const ctx = () => ({ current: { id: "t1", name: "Brf Testgården Alfa", role: world.role }, tenants: [] });
  return {
    canManage,
    requireMember: async () => ctx(),
    requireTenant: async () => { if (!canManage(world.role)) throw new Error("REDIRECT:/app"); return ctx(); },
  };
});

const props = (id = "c1", sp: Record<string, string> = {}) => ({ params: Promise.resolve({ id }), searchParams: Promise.resolve(sp) });
const html = async (page: (p: any) => Promise<any>, p = props()) => renderToStaticMarkup(await page(p));
const redirectOf = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { const m = (e as Error).message; if (m.startsWith("REDIRECT:")) return m.slice(9); throw e; } throw new Error("no redirect happened"); };
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

const DRAFT = { id: "c1", subject: "Hej alla", status: "draft", body_json: { source: "Text" }, recipient_count: 0 };
const TENANT = { name: "Brf Testgården Alfa", sender_name: "Brf Testgården Alfa", reply_to: "styrelsen@alfa.test", footer_text: "Sidfot", daily_send_limit: 500 };

beforeEach(() => { world.role = "sender"; world.tables = { campaigns: DRAFT, tenants: TENANT }; world.calls = []; world.rpc = (n) => (n === "campaign_audience" ? { data: { eligible: 114, active_left_out: 3 } } : { data: null }); });

describe("confirmation page", async () => {
  const { default: Confirm } = await import("../../src/app/app/campaigns/[id]/confirm/page");

  it("shows the association, subject, sender, reply address and the number to type, and sends the shown number along", async () => {
    const h = await html(Confirm);
    for (const t of ["Brf Testgården Alfa", "Hej alla", "styrelsen@alfa.test", "114", "500 mejl per dygn", "3 aktiva adresser får inget utskick", "Köa utskicket"]) expect(h, t).toContain(t);
    expect(h).toMatch(/name="expected"[^>]*value="114"|value="114"[^>]*name="expected"/);
    expect(h).toContain('name="typed"');
  });
  it("offers no way to queue when there are no recipients, the subject is empty or the text is empty", async () => {
    world.rpc = () => ({ data: { eligible: 0, active_left_out: 0 } });
    expect(await html(Confirm)).not.toContain("Köa utskicket</button>");
    world.rpc = (n) => ({ data: { eligible: 5, active_left_out: 0 } });
    world.tables = { campaigns: { ...DRAFT, subject: "  " }, tenants: TENANT };
    const h = await html(Confirm);
    expect(h).toContain("Ämnesraden är tom");
    expect(h).not.toContain("Köa utskicket</button>");
    world.tables = { campaigns: { ...DRAFT, body_json: { source: " " } }, tenants: TENANT };
    expect(await html(Confirm)).toContain("Texten är tom");
  });
  it("warns that the campaign is bigger than the daily limit and blocks it", async () => {
    world.tables = { campaigns: DRAFT, tenants: { ...TENANT, daily_send_limit: 100 } };
    const h = await html(Confirm);
    expect(h).toContain("större än föreningens dagsgräns");
    expect(h).not.toContain("Köa utskicket</button>");
  });
  it("blocks when the number of recipients cannot be read (fails closed)", async () => {
    world.rpc = () => ({ error: { message: "boom" } });
    expect(await html(Confirm)).not.toContain("Köa utskicket</button>");
  });
  it("sends an already queued campaign to its status page, and a board member away", async () => {
    world.tables = { campaigns: { ...DRAFT, status: "queued" }, tenants: TENANT };
    expect(await redirectOf(() => html(Confirm))).toBe("/app/campaigns/c1/status?tenant=t1");
    world.tables = { campaigns: DRAFT, tenants: TENANT }; world.role = "board_viewer";
    expect(await redirectOf(() => html(Confirm))).toBe("/app");
  });
  it("shows a readable error from the last attempt", async () => {
    expect(await html(Confirm, props("c1", { err: "audience_changed" }))).toContain("Listan har ändrats");
  });
  it("404 for a campaign that is not in this association", async () => {
    world.tables = { campaigns: null, tenants: TENANT };
    await expect(html(Confirm)).rejects.toThrow("NOT_FOUND");
  });
});

describe("status page", async () => {
  const { default: Status } = await import("../../src/app/app/campaigns/[id]/status/page");
  const SENT = { ...DRAFT, status: "sending", recipient_count: 114, approved_at: "2026-12-03T10:00:00Z", sent_at: null };
  const counts = (rows: { status: string; n: number }[]) => (n: string) => (n === "campaign_recipient_counts" ? { data: rows } : { data: null });

  it("shows figures that add up, with a line for every status that has someone in it, and no addresses", async () => {
    world.tables = { campaigns: SENT, tenants: TENANT };
    world.rpc = counts([{ status: "sent", n: 100 }, { status: "queued", n: 13 }, { status: "skipped", n: 1 }]);
    const h = await html(Status);
    for (const t of ["Skickade", "Väntar i kö", "Hoppades över", "Siffrorna går ihop", "114"]) expect(h, t).toContain(t);
    expect(h).not.toContain("Siffrorna går inte ihop");
    expect(h).not.toMatch(/@/);
  });
  it("says loudly when the figures do not add up", async () => {
    world.tables = { campaigns: SENT, tenants: TENANT };
    world.rpc = counts([{ status: "sent", n: 100 }]);
    expect(await html(Status)).toContain("Siffrorna går inte ihop (100 av 114)");
  });
  it("shows a message instead of invented figures when they cannot be read", async () => {
    world.tables = { campaigns: SENT, tenants: TENANT };
    world.rpc = () => ({ error: { message: "x" } });
    const h = await html(Status);
    expect(h).toContain("Siffrorna kunde inte hämtas");
    expect(h).not.toContain("Siffrorna går ihop");
  });
  it("gives staff pause and cancel while sending, resume and cancel when paused, nothing when finished", async () => {
    world.rpc = counts([{ status: "queued", n: 114 }]);
    world.tables = { campaigns: SENT, tenants: TENANT };
    let h = await html(Status);
    expect(h).toContain("Pausa utskicket"); expect(h).not.toContain("Återuppta"); expect(h).toContain('name="confirm_cancel"');
    world.tables = { campaigns: { ...SENT, status: "paused" }, tenants: TENANT };
    h = await html(Status);
    expect(h).toContain("Återuppta utskicket"); expect(h).not.toContain("Pausa utskicket");
    world.tables = { campaigns: { ...SENT, status: "sent" }, tenants: TENANT };
    h = await html(Status);
    for (const t of ["Pausa", "Återuppta", "confirm_cancel"]) expect(h, t).not.toContain(t);
  });
  it("shows a board member the figures but no buttons at all", async () => {
    world.role = "board_viewer";
    world.rpc = counts([{ status: "queued", n: 114 }]);
    world.tables = { campaigns: SENT, tenants: TENANT };
    const h = await html(Status);
    expect(h).toContain("Väntar i kö");
    for (const t of ["Pausa", "Återuppta", "Avbryt", "<form"]) expect(h, t).not.toContain(t);
  });
  it("treats a draft as a draft: no figures, a link to the preview", async () => {
    world.tables = { campaigns: DRAFT, tenants: TENANT };
    const h = await html(Status);
    expect(h).toContain("inga mottagare än");
    expect(world.calls.filter((c) => c.name === "campaign_recipient_counts")).toHaveLength(1);   // asked, but not shown
  });
});

describe("queueCampaignAction", async () => {
  const { queueCampaignAction } = await import("../../src/app/app/campaigns/actions");
  const base = { tenant: "t1", id: "c1", expected: "114", typed: "114" };

  it("queues with the number the sender was shown, and goes to the status page", async () => {
    world.rpc = () => ({ data: { already_queued: false } });
    expect(await redirectOf(() => queueCampaignAction(form(base)))).toBe("/app/campaigns/c1/status?tenant=t1&msg=queued");
    expect(world.calls).toEqual([{ name: "queue_campaign", args: { p_tenant: "t1", p_campaign: "c1", p_expected_count: 114 } }]);
  });
  it("does NOT call the database when the typed number is wrong, missing or not a number", async () => {
    for (const typed of ["113", "", "114 st", "tre"]) {
      world.calls = [];
      expect(await redirectOf(() => queueCampaignAction(form({ ...base, typed })))).toBe("/app/campaigns/c1/confirm?tenant=t1&err=confirm_mismatch");
      expect(world.calls, typed).toEqual([]);
    }
    for (const expected of ["", "0", "-3", "abc", "1.5"]) {
      world.calls = [];
      expect(await redirectOf(() => queueCampaignAction(form({ ...base, expected })))).toBe("/app/campaigns/c1/confirm?tenant=t1&err=bad_count");
      expect(world.calls, expected).toEqual([]);
    }
  });
  it("passes the database's refusal on as a code the page can explain", async () => {
    for (const code of ["audience_changed", "daily_limit_exceeded", "terms_not_accepted", "forbidden"]) {
      world.rpc = () => ({ error: { message: code } });
      expect(await redirectOf(() => queueCampaignAction(form(base)))).toBe(`/app/campaigns/c1/confirm?tenant=t1&err=${code}`);
    }
  });
  it("says so when the campaign was already queued (a double click)", async () => {
    world.rpc = () => ({ data: { already_queued: true } });
    expect(await redirectOf(() => queueCampaignAction(form(base)))).toBe("/app/campaigns/c1/status?tenant=t1&msg=already_queued");
  });
  it("sends a board member away before anything happens", async () => {
    world.role = "board_viewer";
    expect(await redirectOf(() => queueCampaignAction(form(base)))).toBe("/app");
    expect(world.calls).toEqual([]);
  });
});

describe("setCampaignStateAction", async () => {
  const { setCampaignStateAction } = await import("../../src/app/app/campaigns/actions");
  const base = { tenant: "t1", id: "c1" };

  it("pauses and resumes", async () => {
    expect(await redirectOf(() => setCampaignStateAction(form({ ...base, action: "pause" })))).toBe("/app/campaigns/c1/status?tenant=t1&msg=paused");
    expect(await redirectOf(() => setCampaignStateAction(form({ ...base, action: "resume" })))).toBe("/app/campaigns/c1/status?tenant=t1&msg=resumed");
    expect(world.calls.map((c) => c.args.p_action)).toEqual(["pause", "resume"]);
  });
  it("cancels only with the tick box, and never calls the database without it", async () => {
    expect(await redirectOf(() => setCampaignStateAction(form({ ...base, action: "cancel" })))).toBe("/app/campaigns/c1/status?tenant=t1&err=confirm_cancel");
    expect(await redirectOf(() => setCampaignStateAction(form({ ...base, action: "cancel", confirm_cancel: "on" })))).toBe("/app/campaigns/c1/status?tenant=t1&err=confirm_cancel");
    expect(world.calls).toEqual([]);
    expect(await redirectOf(() => setCampaignStateAction(form({ ...base, action: "cancel", confirm_cancel: "yes" })))).toBe("/app/campaigns/c1/status?tenant=t1&msg=cancelled");
    expect(world.calls).toEqual([{ name: "set_campaign_state", args: { p_campaign: "c1", p_action: "cancel" } }]);
  });
  it("refuses an unknown action without calling the database, and passes a refusal on", async () => {
    expect(await redirectOf(() => setCampaignStateAction(form({ ...base, action: "explode" })))).toBe("/app/campaigns/c1/status?tenant=t1&err=bad_state");
    expect(world.calls).toEqual([]);
    world.rpc = () => ({ error: { message: "bad_state" } });
    expect(await redirectOf(() => setCampaignStateAction(form({ ...base, action: "pause" })))).toBe("/app/campaigns/c1/status?tenant=t1&err=bad_state");
  });
});

describe("list of campaigns", async () => {
  const { default: List } = await import("../../src/app/app/campaigns/page");
  const rows = [
    { id: "a", subject: "Skickat", status: "sent", created_at: "2026-12-01T10:00:00Z", recipient_count: 114 },
    { id: "b", subject: "Utkastet", status: "draft", created_at: "2026-12-02T10:00:00Z", recipient_count: 0 },
  ];
  beforeEach(() => {
    world.tables = { campaigns: rows };
    world.rpc = (n) => (n === "campaign_recipient_counts" ? { data: [{ campaign_id: "a", status: "sent", n: 110 }, { campaign_id: "a", status: "skipped", n: 1 }, { campaign_id: "a", status: "bounced", n: 3 }] } : { data: null });
  });
  it("shows figures per queued campaign, dashes for drafts, and a link to the status page", async () => {
    const h = renderToStaticMarkup(await List({ searchParams: Promise.resolve({}) }));
    expect(h).toContain("114");
    expect(h).toContain("/app/campaigns/a/status?tenant=t1");
    expect(h).not.toContain("/app/campaigns/b/status");
    expect(h).toContain("Nytt utskick");
  });
  it("still lists the campaigns when the figures cannot be read", async () => {
    world.rpc = () => ({ error: { message: "x" } });
    const h = renderToStaticMarkup(await List({ searchParams: Promise.resolve({}) }));
    expect(h).toContain("Utkastet");
  });
  it("gives a board member the list without the button for a new campaign", async () => {
    world.role = "board_viewer";
    expect(renderToStaticMarkup(await List({ searchParams: Promise.resolve({}) }))).not.toContain("Nytt utskick");
  });
});
