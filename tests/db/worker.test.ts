// M4 part B: the sending worker and the unsubscribe function against a real Postgres. Nothing leaves the machine:
// the provider is a fake that remembers mails. Each test makes its own association and removes it afterwards.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type pg from "pg";
import { MASTER_KEY } from "./fixtures";
import { subscriberHash } from "../../src/lib/suppression";
import { FakeProvider } from "../../src/lib/mail/provider";
import { renderBody } from "../../src/lib/campaign-render";
import { runWorkerOnce, type WorkerDb } from "../../src/lib/worker";
import { admin, as, pool, rejects } from "./helpers";
import { USERS } from "./fixtures";

afterAll(() => pool.end());
const KEYS = { "1": "k".repeat(40) };
const DEPS = { baseUrl: "https://utskick.example.org", keys: KEYS, fromAddress: "utskick@example.org" };
const SCALAR = new Set(["complete_recipient", "finish_campaigns", "unsubscribe_by_recipient", "freeze_campaign_content"]);

/** Calls a database function as the service role, one transaction per call, like the real API does. */
function serviceDb(): WorkerDb {
  return {
    async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("set local role service_role");
        const keys = Object.keys(args);
        const r = await c.query(`select * from public.${fn}(${keys.map((k, i) => `${k} := $${i + 1}`).join(", ")})`, keys.map((k) => args[k]));
        await c.query("commit");
        return (SCALAR.has(fn) ? (r.rows[0]?.[fn] ?? null) : r.rows) as T;
      } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
    },
  };
}

const made: string[] = [];
afterEach(async () => {
  for (const t of made.splice(0)) {
    await admin(async (c) => {
      await c.query("begin");
      await c.query("set local dg.allow_audit_purge = 'on'");
      await c.query("delete from tenants where id = $1", [t]);
      await c.query("commit");
    });
  }
});

type Sub = { email: string; status?: string; source?: string };
async function world(subs: Sub[], opts: { campaigns?: number; frozen?: boolean; status?: string } = {}) {
  return admin(async (c: pg.PoolClient) => {
    const slug = "w" + Math.random().toString(36).slice(2, 10);
    const t = (await c.query(
      `insert into tenants (name, slug, sender_name, reply_to, footer_text, daily_send_limit) values ('Brf Worker', $1, 'Brf Worker', 'styrelsen@example.org', 'Sidfot rad', 1000) returning id`, [slug])).rows[0].id as string;
    made.push(t);
    const subIds: string[] = [];
    for (const s of subs) {
      subIds.push((await c.query(
        `insert into subscribers (tenant_id,email,email_hash,source,status) values ($1,$2,$3,$4,$5) returning id`,
        [t, s.email, subscriberHash(MASTER_KEY, t, s.email), s.source ?? "import", s.status ?? "active"])).rows[0].id);
    }
    const campaigns: string[] = [];
    for (let i = 0; i < (opts.campaigns ?? 1); i++) {
      const frozen = opts.frozen ?? false;
      const body = renderBody("# Hej\n\nText nummer " + i);
      const cid = (await c.query(
        `insert into campaigns (tenant_id, subject, body_json, status, approved_at, recipient_count, html, text_body)
         values ($1, 'Ämne ' || $2::text, jsonb_build_object('format','text1','source', $3::text), $4, now(), $5, $6, $7) returning id`,
        [t, i, "# Hej\n\nText nummer " + i, opts.status ?? "queued", subs.length, frozen ? body.html : null, frozen ? body.text : null])).rows[0].id as string;
      campaigns.push(cid);
      for (const sid of subIds) await c.query(`insert into campaign_recipients (tenant_id,campaign_id,subscriber_id) values ($1,$2,$3)`, [t, cid, sid]);
    }
    return { t, subIds, campaigns };
  });
}
const statuses = (campaign: string) => admin(async (c) => (await c.query(`select status::text s, count(*)::int n from campaign_recipients where campaign_id=$1 group by 1 order by 1`, [campaign])).rows.reduce((o: any, r: any) => ({ ...o, [r.s]: r.n }), {}));
const campaignRow = (id: string) => admin(async (c) => (await c.query(`select status::text, html, text_body, sent_at from campaigns where id=$1`, [id])).rows[0]);
const q = <T = any>(sql: string, p: unknown[] = []) => admin(async (c) => (await c.query(sql, p)).rows as T[]);

describe("worker: happy path", () => {
  it("freezes the content from the stored source, sends to exactly the eligible people once, and finishes the campaign", async () => {
    const w = await world([{ email: "a@example.com" }, { email: "b@example.com", source: "form" }, { email: "c@example.com" }]);
    const p = new FakeProvider();
    const r = await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
    expect(r).toMatchObject({ frozen: 1, claimed: 3, sent: 3, rejected: 0, failed: 0, unknown: 0, finished: 1, errors: 0 });
    expect(p.sent.map((m) => m.to).sort()).toEqual(["a@example.com", "b@example.com", "c@example.com"]);
    expect(await statuses(w.campaigns[0])).toEqual({ sent: 3 });
    const c = await campaignRow(w.campaigns[0]);
    expect(c.status).toBe("sent");
    expect(c.sent_at).toBeInstanceOf(Date);
    expect(c.html).toBe(renderBody("# Hej\n\nText nummer 0").html);          // the frozen body is our renderer's output
    const m = p.sent[0];
    expect(m.subject).toBe("Ämne 0");
    expect(m.replyTo).toBe("styrelsen@example.org");
    expect(m.fromName).toBe("Brf Worker");
    expect(m.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(m.html).toContain("Sidfot rad");
    // every mail has ITS OWN link
    const links = p.sent.map((x) => x.headers["List-Unsubscribe"]);
    expect(new Set(links).size).toBe(3);
    const ids = await q(`select provider_message_id from campaign_recipients where campaign_id=$1`, [w.campaigns[0]]);
    expect(ids.every((x) => /^fake-/.test(x.provider_message_id))).toBe(true);
  });

  it("running the worker again sends nothing more (no double sending)", async () => {
    await world([{ email: "a@example.com" }, { email: "b@example.com" }]);
    const p = new FakeProvider();
    await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
    const again = await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
    expect(again).toMatchObject({ claimed: 0, sent: 0 });
    expect(p.sent).toHaveLength(2);
  });

  it("respects the batch size and finishes over several rounds", async () => {
    const w = await world([1, 2, 3, 4, 5].map((i) => ({ email: `p${i}@example.com` })));
    const p = new FakeProvider();
    expect(await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p, batch: 2 })).toMatchObject({ claimed: 2, finished: 0 });
    expect((await campaignRow(w.campaigns[0])).status).toBe("sending");
    await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p, batch: 2 });
    expect(await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p, batch: 2 })).toMatchObject({ claimed: 1, finished: 1 });
    expect(p.sent).toHaveLength(5);
    expect(new Set(p.sent.map((m) => m.to)).size).toBe(5);
  });
});

describe("worker: who is NOT mailed", () => {
  it("skips people who unsubscribed, were deactivated or suppressed after the campaign was queued, and sends to the rest", async () => {
    const w = await world([{ email: "ok@example.com" }, { email: "gone@example.com" }, { email: "off@example.com" }, { email: "supp@example.com" }]);
    await q(`update subscribers set status='unsubscribed' where id=$1`, [w.subIds[1]]);
    await q(`update subscribers set status='inactive' where id=$1`, [w.subIds[2]]);
    await q(`insert into suppressions (tenant_id,email_hash,reason) values ($1,$2,'manual')`, [w.t, subscriberHash(MASTER_KEY, w.t, "supp@example.com")]);
    const p = new FakeProvider();
    await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
    expect(p.sent.map((m) => m.to)).toEqual(["ok@example.com"]);
    expect(await statuses(w.campaigns[0])).toEqual({ sent: 1, skipped: 3 });
    expect((await campaignRow(w.campaigns[0])).status).toBe("sent");
  });

  it("skips a recipient whose address was erased after queueing (no person left)", async () => {
    const w = await world([{ email: "ok@example.com" }, { email: "erased@example.com" }]);
    await q(`delete from subscribers where id=$1`, [w.subIds[1]]);
    const p = new FakeProvider();
    await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
    expect(p.sent).toHaveLength(1);
    expect(await statuses(w.campaigns[0])).toEqual({ sent: 1, skipped: 1 });
  });

  it("does not touch paused, cancelled, draft or unfrozen-and-not-queued campaigns", async () => {
    for (const status of ["paused", "cancelled", "draft", "sent"]) {
      const w = await world([{ email: "x@example.com" }], { status, frozen: true });
      const p = new FakeProvider();
      const r = await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
      expect(r.claimed, status).toBe(0);
      expect(p.sent, status).toHaveLength(0);
      expect(await statuses(w.campaigns[0]), status).toEqual({ queued: 1 });
    }
  });

  it("claim_recipients hands out nothing from a campaign whose content is not frozen yet", async () => {
    await world([{ email: "x@example.com" }]);
    expect(await serviceDb().rpc<unknown[]>("claim_recipients", { p_limit: 10 })).toHaveLength(0);
  });

  it("only mails people of the campaign's own association", async () => {
    const a = await world([{ email: "a1@example.com" }], { frozen: true });
    const b = await world([{ email: "b1@example.com" }], { frozen: true });
    const p = new FakeProvider();
    await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
    const rows = await q(`select t.id from campaign_recipients r join tenants t on t.id=r.tenant_id where r.status='sent' and t.id in ($1,$2)`, [a.t, b.t]);
    expect(rows).toHaveLength(2);
    expect(p.sent.map((m) => m.to).sort()).toEqual(["a1@example.com", "b1@example.com"]);
  });
});

describe("worker: at most once (D-002)", () => {
  it("a provider that crashes leaves the row 'unknown', which is never retried; a refusal is 'rejected'", async () => {
    const w = await world([{ email: "ok@example.com" }, { email: "boom@example.com" }, { email: "no@example.com" }]);
    const p = new FakeProvider((m) => (m.to.startsWith("boom") ? "crash" : m.to.startsWith("no@") ? "reject" : "ok"));
    const r = await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
    expect(r).toMatchObject({ sent: 1, unknown: 1, rejected: 1, finished: 1 });
    expect(await statuses(w.campaigns[0])).toEqual({ rejected: 1, sent: 1, unknown: 1 });
    const again = await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
    expect(again.claimed).toBe(0);
    expect(p.sent).toHaveLength(1);
  });

  it("a worker that died after claiming leaves rows 'sending'; they become 'unknown' after 10 minutes, not before, and are never sent", async () => {
    const w = await world([{ email: "a@example.com" }, { email: "b@example.com" }]);
    const db = serviceDb();
    await runWorkerOnce({ ...DEPS, db, provider: new FakeProvider(), batch: 0 + 1 });       // freezes, sends 1
    const claimed = await db.rpc<any[]>("claim_recipients", { p_limit: 5 });                // takes the other one, then "dies"
    expect(claimed).toHaveLength(1);
    expect(await statuses(w.campaigns[0])).toMatchObject({ sending: 1, sent: 1 });
    const p = new FakeProvider();
    await runWorkerOnce({ ...DEPS, db, provider: p });
    expect(await statuses(w.campaigns[0])).toMatchObject({ sending: 1 });                    // still within 10 minutes
    expect((await campaignRow(w.campaigns[0])).status).toBe("sending");                      // not finished while a row is in flight
    await q(`update campaign_recipients set claimed_at = now() - interval '11 minutes' where campaign_id=$1 and status='sending'`, [w.campaigns[0]]);
    const r = await runWorkerOnce({ ...DEPS, db, provider: p });
    expect(p.sent).toHaveLength(0);
    expect(await statuses(w.campaigns[0])).toEqual({ sent: 1, unknown: 1 });
    expect(r.finished).toBe(1);
  });

  it("a late report from the provider can still settle an 'unknown' row, but nothing can overwrite a finished one", async () => {
    const w = await world([{ email: "a@example.com" }]);
    const db = serviceDb();
    await runWorkerOnce({ ...DEPS, db, provider: new FakeProvider(() => "crash") });
    const id = (await q(`select id from campaign_recipients where campaign_id=$1`, [w.campaigns[0]]))[0].id;
    expect(await db.rpc("complete_recipient", { p_id: id, p_status: "sent", p_message_id: "late-1" })).toBe(true);
    expect(await db.rpc("complete_recipient", { p_id: id, p_status: "failed" })).toBe(false);
    expect(await statuses(w.campaigns[0])).toEqual({ sent: 1 });
    await expect(db.rpc("complete_recipient", { p_id: id, p_status: "delivered" })).rejects.toThrow();
    await expect(db.rpc("complete_recipient", { p_id: id, p_status: "sent", p_message_id: "a\nb" })).rejects.toThrow();
  });

  it("two workers claiming at the same moment never get the same recipient", async () => {
    const w = await world(Array.from({ length: 40 }, (_, i) => ({ email: `u${i}@example.com` })), { frozen: true });
    const db = serviceDb();
    const rounds = await Promise.all(Array.from({ length: 6 }, () => db.rpc<any[]>("claim_recipients", { p_limit: 15 })));
    const ids = rounds.flat().map((r) => r.recipient_id);
    expect(ids.length).toBe(new Set(ids).size);
    expect(ids.length).toBe(40);
    expect(await statuses(w.campaigns[0])).toEqual({ sending: 40 });
  });

  it("pausing makes the worker stop: a paused campaign hands out nothing more", async () => {
    const w = await world(Array.from({ length: 6 }, (_, i) => ({ email: `u${i}@example.com` })));
    const p = new FakeProvider();
    await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p, batch: 2 });
    await q(`update campaigns set status='paused' where id=$1`, [w.campaigns[0]]);
    expect((await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p, batch: 2 })).claimed).toBe(0);
    expect(p.sent).toHaveLength(2);
    expect(await statuses(w.campaigns[0])).toEqual({ queued: 4, sent: 2 });
  });
});

describe("unsubscribe_by_recipient", () => {
  async function sentTo(email: string) {
    const w = await world([{ email }, { email: "other@example.com" }], { campaigns: 2, frozen: true });
    const rid = (await q(`select r.id from campaign_recipients r join subscribers s on s.id=r.subscriber_id where r.campaign_id=$1 and s.email=$2`, [w.campaigns[0], email]))[0].id as string;
    return { ...w, rid };
  }

  it("marks the person unsubscribed, puts the address on the suppression list and skips every waiting mail for that person in all campaigns", async () => {
    const w = await sentTo("me@example.com");
    await serviceDb().rpc("unsubscribe_by_recipient", { p_recipient: w.rid });
    expect((await q(`select status::text s from subscribers where id=$1`, [w.subIds[0]]))[0].s).toBe("unsubscribed");
    expect(await q(`select reason from suppressions where tenant_id=$1 and email_hash=$2`, [w.t, subscriberHash(MASTER_KEY, w.t, "me@example.com")])).toEqual([{ reason: "unsubscribed" }]);
    expect(await statuses(w.campaigns[0])).toEqual({ queued: 1, skipped: 1 });
    expect(await statuses(w.campaigns[1])).toEqual({ queued: 1, skipped: 1 });
    const p = new FakeProvider();
    await runWorkerOnce({ ...DEPS, db: serviceDb(), provider: p });
    expect(p.sent.map((m) => m.to)).toEqual(["other@example.com", "other@example.com"]);
  });

  it("is idempotent, writes one audit row without any address, and leaves other people and associations alone", async () => {
    const w = await sentTo("me@example.com");
    const other = await world([{ email: "me@example.com" }], { frozen: true });
    await serviceDb().rpc("unsubscribe_by_recipient", { p_recipient: w.rid });
    await serviceDb().rpc("unsubscribe_by_recipient", { p_recipient: w.rid });
    const audit = await q(`select action, target from audit_log where tenant_id=$1 and action='subscriber.unsubscribed'`, [w.t]);
    expect(audit).toHaveLength(1);
    expect(audit[0].target).not.toMatch(/@/);
    expect((await q(`select status::text s from subscribers where id=$1`, [w.subIds[1]]))[0].s).toBe("active");
    expect((await q(`select status::text s from subscribers where id=$1`, [other.subIds[0]]))[0].s).toBe("active");   // same address, other association
    expect(await statuses(other.campaigns[0])).toEqual({ queued: 1 });
  });

  it("answers the same for an id that does not exist, a recipient whose person was erased, and keeps bounced/complained as they are", async () => {
    const db = serviceDb();
    const answers: unknown[] = [];
    answers.push(await db.rpc("unsubscribe_by_recipient", { p_recipient: "00000000-0000-4000-8000-0000000000ff" }));
    const w = await sentTo("me@example.com");
    await q(`delete from subscribers where id=$1`, [w.subIds[0]]);
    answers.push(await db.rpc("unsubscribe_by_recipient", { p_recipient: w.rid }));
    const x = await sentTo("bounce@example.com");
    await q(`update subscribers set status='bounced' where id=$1`, [x.subIds[0]]);
    answers.push(await db.rpc("unsubscribe_by_recipient", { p_recipient: x.rid }));
    expect(new Set(answers.map(String)).size).toBe(1);                  // the caller cannot tell the cases apart
    expect((await q(`select status::text s from subscribers where id=$1`, [x.subIds[0]]))[0].s).toBe("bounced");
  });
});

describe("these functions are for the server only", () => {
  const calls: [string, unknown[]][] = [
    [`select * from public.worker_campaigns_to_freeze(5)`, []],
    [`select * from public.claim_recipients(5)`, []],
    [`select public.complete_recipient('00000000-0000-4000-8000-000000000001','sent','x')`, []],
    [`select public.finish_campaigns()`, []],
    [`select public.unsubscribe_by_recipient('00000000-0000-4000-8000-000000000001')`, []],
  ];
  it("logged-in users, board members and anonymous callers are refused", async () => {
    for (const actor of [{ sub: USERS.admin, aal: "aal2" as const }, { sub: USERS.senderAlfa, aal: "aal2" as const }, { sub: USERS.boardAlfa, aal: "aal2" as const }, { role: "anon" as const }]) {
      await as(actor, async (c) => { for (const [sql, p] of calls) expect(await rejects(c, sql, p), sql).toBe(true); });
    }
  });
});

describe("claim_recipients (migration 0013): skipped rows do not use up the batch", () => {
  it("hands out p_limit eligible rows even when the first rows in line are all skipped", async () => {
    const subs = [...Array.from({ length: 12 }, (_, i) => ({ email: `gone${i}@example.com`, status: "unsubscribed" })),
                  ...Array.from({ length: 5 }, (_, i) => ({ email: `ok${i}@example.com` }))];
    const w = await world(subs, { frozen: true });
    await q(`update campaign_recipients set updated_at = now() - interval '1 hour' where subscriber_id = any($1::uuid[])`, [w.subIds.slice(0, 12)]);   // skipped ones come first
    const got = await serviceDb().rpc<any[]>("claim_recipients", { p_limit: 5 });
    expect(got).toHaveLength(5);
    expect(await statuses(w.campaigns[0])).toEqual({ sending: 5, skipped: 12 });
  });
});

describe("campaign_recipient_counts (migration 0013)", () => {
  const sql = `select * from public.campaign_recipient_counts($1)`;
  it("gives members of the association (staff and board) numbers per status, and nothing about other associations", async () => {
    const a = await world([{ email: "a@example.com" }, { email: "b@example.com" }, { email: "c@example.com" }], { frozen: true });
    const other = await world([{ email: "o@example.com" }], { frozen: true });
    await q(`update campaign_recipients set status='sent' where subscriber_id=$1`, [a.subIds[0]]);
    await q(`update campaign_recipients set status='skipped' where subscriber_id=$1`, [a.subIds[1]]);
    await q(`insert into memberships (user_id, tenant_id, role) values ($1,$2,'sender'), ($3,$2,'board_viewer')`, [USERS.senderBeta, a.t, USERS.boardAlfa]);
    for (const sub of [USERS.senderBeta, USERS.boardAlfa]) {
      await as({ sub, aal: "aal2" }, async (c) => {
        const rows = (await c.query(sql, [a.t])).rows;
        const by = Object.fromEntries(rows.map((r: any) => [r.status, r.n]));
        expect(by).toEqual({ sent: 1, skipped: 1, queued: 1 });
        expect(rows.every((r: any) => r.campaign_id === a.campaigns[0])).toBe(true);
        expect(Object.keys(rows[0]).sort()).toEqual(["campaign_id", "n", "status"]);   // numbers only
        expect((await c.query(`select * from public.campaign_recipient_counts($1,$2)`, [a.t, other.campaigns[0]])).rows).toEqual([]);   // another association's campaign id gives nothing
      });
    }
    await q(`delete from memberships where tenant_id=$1`, [a.t]);
  });
  it("refuses strangers, members of another association and anonymous callers", async () => {
    const a = await world([{ email: "a@example.com" }], { frozen: true });
    for (const actor of [{ sub: USERS.senderNone, aal: "aal2" as const }, { sub: USERS.senderBeta, aal: "aal2" as const }, { role: "anon" as const }])
      await as(actor, async (c) => expect(await rejects(c, sql, [a.t])).toBe(true));
  });
});
