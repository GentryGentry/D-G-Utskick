// M4 (database): queueing a campaign. Nothing is sent. The test names say which rule each one protects.
import { afterAll, describe, expect, it } from "vitest";
import { MASTER_KEY, USERS } from "./fixtures";
import { subscriberHash } from "../../src/lib/suppression";
import { admin, as, pool, rejects } from "./helpers";

afterAll(() => pool.end());
const tenant = async (slug: string) => admin(async (c) => (await c.query(`select id from tenants where slug=$1`, [slug])).rows[0].id as string);
const H = (t: string, e: string) => subscriberHash(MASTER_KEY, t, e);
const SND = { sub: USERS.senderAlfa, aal: "aal2" as const };
const ADM = { sub: USERS.admin, aal: "aal2" as const };

// Starts every test from a known list in Alfa: 3 eligible, plus one of each kind that must NOT receive anything.
async function arrange(q: any, t: string, opts: { limit?: number } = {}) {
  await q.query("reset role");
  await q.query(`delete from campaigns where tenant_id=$1`, [t]);
  await q.query(`delete from subscribers where tenant_id=$1`, [t]);
  await q.query(`delete from suppressions where tenant_id=$1`, [t]);
  const ins = (email: string, source: string, status: string) =>
    q.query(`insert into subscribers (tenant_id,email,email_hash,source,status) values ($1,$2,$3,$4,$5)`, [t, email, H(t, email), source, status]);
  await ins("a@example.com", "import", "active");
  await ins("b@example.com", "form", "active");
  await ins("c@example.com", "import", "active");
  await ins("hand@example.com", "manual", "active");
  await ins("off@example.com", "import", "inactive");
  await ins("gone@example.com", "import", "unsubscribed");
  await ins("supp@example.com", "import", "active");
  await q.query(`insert into suppressions (tenant_id,email_hash,reason) values ($1,$2,'manual')`, [t, H(t, "supp@example.com")]);
  if (opts.limit !== undefined) await q.query(`update tenants set daily_send_limit=$2 where id=$1`, [t, opts.limit]);
  const id = (await q.query(
    `insert into campaigns (tenant_id,subject,body_json,created_by) values ($1,'Hej','{"format":"text1","source":"Text"}',$2) returning id`,
    [t, USERS.senderAlfa])).rows[0].id as string;
  await q.query(`set local role authenticated`);
  return id;
}
const queue = (q: any, t: string, id: string, n: number) => q.query(`select public.queue_campaign($1,$2,$3) r`, [t, id, n]).then((r: any) => r.rows[0].r);
const recips = async (q: any, id: string) => { await q.query("reset role"); return (await q.query(`select status, count(*)::int n from campaign_recipients where campaign_id=$1 group by 1`, [id])).rows; };

describe("queue_campaign", () => {
  it("queues exactly the Q3(c) audience minus suppressions, freezes the count and writes an audit row without addresses", async () => {
    const t = await tenant("alfa");
    await as(SND, async (q) => {
      const id = await arrange(q, t);
      const r = await queue(q, t, id, 3);
      expect(r).toMatchObject({ recipients: 3, already_queued: false, status: "queued" });
      expect(await recips(q, id)).toEqual([{ status: "queued", n: 3 }]);
      const c = (await q.query(`select status, recipient_count, approved_by, approved_at from campaigns where id=$1`, [id])).rows[0];
      expect(c).toMatchObject({ status: "queued", recipient_count: 3, approved_by: USERS.senderAlfa });
      expect(c.approved_at).toBeInstanceOf(Date);
      const names = (await q.query(`select s.email from campaign_recipients r join subscribers s on s.id=r.subscriber_id where r.campaign_id=$1 order by 1`, [id])).rows.map((x: any) => x.email);
      expect(names).toEqual(["a@example.com", "b@example.com", "c@example.com"]);
      const audit = (await q.query(`select action, target from audit_log where tenant_id=$1 and action='campaign.queued'`, [t])).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0].target).not.toMatch(/@/);
    });
  });

  it("a double click gives the same campaign and does not create a second set of recipients", async () => {
    const t = await tenant("alfa");
    await as(SND, async (q) => {
      const id = await arrange(q, t);
      await queue(q, t, id, 3);
      const again = await queue(q, t, id, 3);
      expect(again).toMatchObject({ already_queued: true, recipients: 3 });
      expect(await recips(q, id)).toEqual([{ status: "queued", n: 3 }]);
      expect((await q.query(`select count(*)::int n from audit_log where action='campaign.queued' and tenant_id=$1`, [t])).rows[0].n).toBe(1);
    });
  });

  it("refuses when the list changed since the sender looked (audience_changed) and queues nothing", async () => {
    const t = await tenant("alfa");
    await as(SND, async (q) => {
      const id = await arrange(q, t);
      expect(await rejects(q, `select public.queue_campaign($1,$2,4)`, [t, id])).toBe(true);
      expect(await rejects(q, `select public.queue_campaign($1,$2,2)`, [t, id])).toBe(true);
      expect(await recips(q, id)).toEqual([]);
      expect((await q.query(`select status from campaigns where id=$1`, [id])).rows[0].status).toBe("draft");
    });
  });

  it("refuses without two-step login, without accepted terms, as board member, as a stranger and in another association", async () => {
    const t = await tenant("alfa"); const beta = await tenant("beta");
    let id = "";
    await as(SND, async (q) => { id = await arrange(q, t); });
    // as() rolls back, so recreate the state for each actor.
    const cases: [string, any][] = [
      ["aal1", { sub: USERS.senderAlfa, aal: "aal1" }],
      ["no terms", { sub: USERS.senderAlfa, aal: "aal2", setup: `set local dg.allow_audit_purge='on'; delete from terms_acceptances where user_id='${USERS.senderAlfa}'` }],
      ["board", { sub: USERS.boardAlfa, aal: "aal2" }],
      ["stranger", { sub: USERS.senderNone, aal: "aal2" }],
      ["other association", { sub: USERS.senderBeta, aal: "aal2" }],
    ];
    for (const [name, actor] of cases) {
      await as(actor, async (q) => {
        const cid = await arrange(q, t);
        expect(await rejects(q, `select public.queue_campaign($1,$2,3)`, [t, cid]), name).toBe(true);
        expect(await recips(q, cid), name).toEqual([]);
      });
    }
    // The Beta sender also cannot use Beta's tenant id with Alfa's campaign.
    await as({ sub: USERS.senderBeta, aal: "aal2" }, async (q) => {
      const cid = await arrange(q, t);
      expect(await rejects(q, `select public.queue_campaign($1,$2,3)`, [beta, cid])).toBe(true);
    });
    expect(id).not.toBe("");
  });

  it("dg_admin may queue (admin is exempt from the terms), also needing aal2", async () => {
    const t = await tenant("alfa");
    await as(ADM, async (q) => {
      const id = await arrange(q, t);
      await q.query("reset role"); await q.query(`update campaigns set created_by=$2 where id=$1`, [id, USERS.admin]); await q.query(`set local role authenticated`);
      expect((await queue(q, t, id, 3)).recipients).toBe(3);
    });
    await as({ sub: USERS.admin, aal: "aal1" }, async (q) => {
      const id = await arrange(q, t);
      expect(await rejects(q, `select public.queue_campaign($1,$2,3)`, [t, id])).toBe(true);
    });
  });

  it("refuses an empty subject, an empty text and an empty list", async () => {
    const t = await tenant("alfa");
    await as(SND, async (q) => {
      const id = await arrange(q, t);
      await q.query("reset role"); await q.query(`update campaigns set subject='  ' where id=$1`, [id]); await q.query(`set local role authenticated`);
      expect(await rejects(q, `select public.queue_campaign($1,$2,3)`, [t, id])).toBe(true);
      await q.query("reset role"); await q.query(`update campaigns set subject='Hej', body_json='{"format":"text1","source":"  "}' where id=$1`, [id]); await q.query(`set local role authenticated`);
      expect(await rejects(q, `select public.queue_campaign($1,$2,3)`, [t, id])).toBe(true);
      await q.query("reset role"); await q.query(`update campaigns set body_json='{"format":"text1","source":"x"}' where id=$1`, [id]);
      await q.query(`delete from subscribers where tenant_id=$1`, [t]);
      await q.query(`set local role authenticated`);
      expect(await rejects(q, `select public.queue_campaign($1,$2,0)`, [t, id])).toBe(true);
    });
  });

  it("enforces the daily limit, counting what was queued earlier today, and lets a cancelled campaign give back what it never sent", async () => {
    const t = await tenant("alfa");
    await as(SND, async (q) => {
      const id = await arrange(q, t, { limit: 5 });
      await queue(q, t, id, 3); // uses 3 of 5
      await q.query("reset role");
      const id2 = (await q.query(`insert into campaigns (tenant_id,subject,body_json,created_by) values ($1,'Två','{"format":"text1","source":"x"}',$2) returning id`, [t, USERS.senderAlfa])).rows[0].id;
      await q.query(`set local role authenticated`);
      expect(await rejects(q, `select public.queue_campaign($1,$2,3)`, [t, id2])).toBe(true); // 3 + 3 > 5
      await q.query(`select public.set_campaign_state($1,'cancel')`, [id]); // nothing was sent: all 3 given back
      expect((await queue(q, t, id2, 3)).recipients).toBe(3);
    });
  });

  it("does not count a campaign from more than 24 hours ago", async () => {
    const t = await tenant("alfa");
    await as(SND, async (q) => {
      const id = await arrange(q, t, { limit: 4 });
      await queue(q, t, id, 3);
      await q.query("reset role");
      await q.query(`update campaigns set approved_at = now() - interval '25 hours' where id=$1`, [id]);
      const id2 = (await q.query(`insert into campaigns (tenant_id,subject,body_json,created_by) values ($1,'Två','{"format":"text1","source":"x"}',$2) returning id`, [t, USERS.senderAlfa])).rows[0].id;
      await q.query(`set local role authenticated`);
      expect((await queue(q, t, id2, 3)).recipients).toBe(3);
    });
  });

  it("a queued campaign can no longer be edited, and users cannot set status or html themselves", async () => {
    const t = await tenant("alfa");
    await as(SND, async (q) => {
      const id = await arrange(q, t);
      await queue(q, t, id, 3);
      const edit = async (sql: string) => { await q.query("savepoint e"); try { const r = await q.query(sql, [id]); await q.query("release savepoint e"); return r.rowCount; } catch { await q.query("rollback to savepoint e"); return -1; } };
      expect(await edit(`update campaigns set subject='ändrat' where id=$1`)).toBe(0); // policy hides it: only drafts
      expect(await edit(`update campaigns set status='sent' where id=$1`)).toBe(-1);
      expect(await edit(`update campaigns set html='<script>x</script>' where id=$1`)).toBe(-1);
      expect(await edit(`delete from campaigns where id=$1`)).toBe(0);
      expect(await rejects(q, `insert into campaign_recipients (tenant_id,campaign_id,subscriber_id) select tenant_id,id,null from campaigns where id=$1`, [id])).toBe(true);
    });
  });
});

describe("freeze_campaign_content", () => {
  it("only the service role can call it, only once, only on a queued campaign", async () => {
    const t = await tenant("alfa");
    await as(SND, async (q) => {
      const id = await arrange(q, t);
      expect(await rejects(q, `select public.freeze_campaign_content($1,'<p>x</p>','x')`, [id])).toBe(true); // user, still a draft
      await queue(q, t, id, 3);
      expect(await rejects(q, `select public.freeze_campaign_content($1,'<p>x</p>','x')`, [id])).toBe(true); // user, queued: still no
    });
    await as({ role: "authenticated", sub: USERS.admin, aal: "aal2" }, async (q) => {
      const id = await arrange(q, t);
      expect(await rejects(q, `select public.freeze_campaign_content($1,'<p>x</p>','x')`, [id])).toBe(true);
    });
  });

  it("freezes once with the service role and refuses a second time, a draft and empty content", async () => {
    const t = await tenant("alfa");
    const c = await pool.connect();
    try {
      await c.query("begin");
      const id = await arrange(c, t); // runs as owner: arrange only needs rows, queue below runs as the sender
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: USERS.senderAlfa, aal: "aal2", role: "authenticated" })]);
      const svc = async (sql: string, p: unknown[]) => { await c.query("savepoint x"); try { await c.query(`set local role service_role`); await c.query(sql, p); await c.query("reset role"); await c.query("release savepoint x"); return false; } catch { await c.query("rollback to savepoint x"); await c.query("reset role"); return true; } };
      expect(await svc(`select public.freeze_campaign_content($1,'<p>x</p>','x')`, [id])).toBe(true); // draft
      await c.query(`set local role authenticated`);
      await c.query(`select public.queue_campaign($1,$2,3)`, [t, id]);
      await c.query("reset role");
      expect(await svc(`select public.freeze_campaign_content($1,'','x')`, [id])).toBe(true);
      expect(await svc(`select public.freeze_campaign_content($1,'<p>Hej</p>','Hej')`, [id])).toBe(false);
      expect(await svc(`select public.freeze_campaign_content($1,'<p>Nytt</p>','Nytt')`, [id])).toBe(true); // already frozen
      const row = (await c.query(`select html, text_body from campaigns where id=$1`, [id])).rows[0];
      expect(row).toEqual({ html: "<p>Hej</p>", text_body: "Hej" });
    } finally { await c.query("rollback"); c.release(); }
  });
});

describe("pause, resume, cancel", () => {
  it("walks queued -> paused -> queued -> cancelled; cancelling marks unstarted rows cancelled and keeps in-flight rows", async () => {
    const t = await tenant("alfa");
    await as(SND, async (q) => {
      const id = await arrange(q, t);
      await queue(q, t, id, 3);
      expect((await q.query(`select public.set_campaign_state($1,'pause') s`, [id])).rows[0].s).toBe("paused");
      expect((await q.query(`select public.set_campaign_state($1,'pause') s`, [id])).rows[0].s).toBe("paused"); // idempotent
      expect((await q.query(`select public.set_campaign_state($1,'resume') s`, [id])).rows[0].s).toBe("queued");
      await q.query("reset role");
      await q.query(`update campaign_recipients set status='sending' where id=(select id from campaign_recipients where campaign_id=$1 limit 1)`, [id]);
      await q.query(`set local role authenticated`);
      expect((await q.query(`select public.set_campaign_state($1,'cancel') s`, [id])).rows[0].s).toBe("cancelled");
      expect((await recips(q, id)).sort((a: any, b: any) => a.status.localeCompare(b.status))).toEqual([{ status: "cancelled", n: 2 }, { status: "sending", n: 1 }]);
      expect(await rejects(q, `select public.set_campaign_state($1,'resume')`, [id])).toBe(true); // cancelled is final
    });
  });

  it("is refused for board members, strangers and other associations, and a draft cannot be paused", async () => {
    const t = await tenant("alfa");
    let id = "";
    await as(SND, async (q) => { id = await arrange(q, t); });
    for (const actor of [{ sub: USERS.boardAlfa, aal: "aal2" as const }, { sub: USERS.senderNone, aal: "aal2" as const }, { sub: USERS.senderBeta, aal: "aal2" as const }]) {
      await as(actor, async (q) => {
        const cid = await arrange(q, t);
        await q.query("reset role"); await q.query(`update campaigns set status='queued' where id=$1`, [cid]); await q.query(`set local role authenticated`);
        for (const a of ["pause", "resume", "cancel"]) expect(await rejects(q, `select public.set_campaign_state($1,$2)`, [cid, a]), `${a}`).toBe(true);
      });
    }
    await as(SND, async (q) => {
      const cid = await arrange(q, t);
      expect(await rejects(q, `select public.set_campaign_state($1,'pause')`, [cid])).toBe(true);
      expect(await rejects(q, `select public.set_campaign_state($1,'explode')`, [cid])).toBe(true);
    });
    expect(id).not.toBe("");
  });

  it("pausing and cancelling work without accepted terms or aal2 (they only reduce sending), resuming does not", async () => {
    const t = await tenant("alfa");
    const noTerms = { sub: USERS.senderAlfa, aal: "aal1" as const,
      setup: `set local dg.allow_audit_purge='on'; delete from terms_acceptances where user_id='${USERS.senderAlfa}'` };
    await as(noTerms, async (q) => {
      const id = await arrange(q, t);
      await q.query("reset role"); await q.query(`update campaigns set status='queued' where id=$1`, [id]); await q.query(`set local role authenticated`);
      expect((await q.query(`select public.set_campaign_state($1,'pause') s`, [id])).rows[0].s).toBe("paused");
      expect(await rejects(q, `select public.set_campaign_state($1,'resume')`, [id])).toBe(true);
      expect((await q.query(`select public.set_campaign_state($1,'cancel') s`, [id])).rows[0].s).toBe("cancelled");
    });
  });
});
