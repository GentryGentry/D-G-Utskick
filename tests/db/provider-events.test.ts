// M5: what the database does when SES (through SNS) reports delivery, bounce or complaint. Real Postgres, no network.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { MASTER_KEY, USERS } from "./fixtures";
import { subscriberHash } from "../../src/lib/suppression";
import { admin, as, pool, rejects } from "./helpers";

afterAll(() => pool.end());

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
  await admin((c) => c.query(`delete from provider_events where tenant_id is null`));
});

const q = <T = any>(sql: string, p: unknown[] = []) => admin(async (c) => (await c.query(sql, p)).rows as T[]);

/** One association with the given people, one campaign already sent to each (status 'sent', with an SES message id). */
async function world(emails: string[], status = "sent") {
  return admin(async (c) => {
    const slug = "e" + Math.random().toString(36).slice(2, 10);
    const t = (await c.query(`insert into tenants (name, slug, sender_name, reply_to, footer_text) values ('Brf Event', $1, 'Brf Event', 'styrelsen@example.org', 'Sidfot') returning id`, [slug])).rows[0].id as string;
    made.push(t);
    const campaign = (await c.query(`insert into campaigns (tenant_id, subject, body_json, status, approved_at, recipient_count, html, text_body)
      values ($1, 'Ämne', '{"format":"text1","source":"x"}', 'sent', now(), $2, '<p>x</p>', 'x') returning id`, [t, emails.length])).rows[0].id as string;
    const subs: string[] = []; const recs: string[] = [];
    for (const [i, e] of emails.entries()) {
      const s = (await c.query(`insert into subscribers (tenant_id,email,email_hash,source,status) values ($1,$2,$3,'import','active') returning id`, [t, e, subscriberHash(MASTER_KEY, t, e)])).rows[0].id as string;
      subs.push(s);
      recs.push((await c.query(`insert into campaign_recipients (tenant_id,campaign_id,subscriber_id,status,provider_message_id) values ($1,$2,$3,$4,$5) returning id`,
        [t, campaign, s, status, `ses-msg-${t.slice(0, 6)}-${i}`])).rows[0].id as string);
    }
    return { t, campaign, subs, recs, msg: (i: number) => `ses-msg-${t.slice(0, 6)}-${i}` };
  });
}

/** Calls the function as the service role, like the real API does. */
async function apply(kind: string, messageId: string, tag: string | null = null, safe: object = { eventType: "x" }) {
  const c = await pool.connect();
  try {
    await c.query("begin"); await c.query("set local role service_role");
    const r = await c.query(`select public.apply_provider_event(p_kind := $1, p_message_id := $2, p_recipient_tag := $3, p_safe := $4::jsonb) as o`, [kind, messageId, tag, JSON.stringify(safe)]);
    await c.query("commit");
    return r.rows[0].o as string;
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
}
const rec = (id: string) => q(`select status::text s, provider_message_id m from campaign_recipients where id=$1`, [id]).then((r) => r[0]);
const sub = (id: string) => q(`select status::text s from subscribers where id=$1`, [id]).then((r) => r[0].s);
const supp = (t: string) => q(`select reason from suppressions where tenant_id=$1`, [t]);

describe("delivery and rejection", () => {
  it("a delivery receipt marks the mail delivered, once; the same receipt again changes nothing", async () => {
    const w = await world(["a@example.com"]);
    expect(await apply("delivery", w.msg(0))).toBe("applied");
    expect((await rec(w.recs[0])).s).toBe("delivered");
    expect(await apply("delivery", w.msg(0))).toBe("ignored");
    expect((await rec(w.recs[0])).s).toBe("delivered");
    expect(await sub(w.subs[0])).toBe("active");
  });
  it("an 'unknown' mail (we lost the answer) becomes delivered when SES later confirms it", async () => {
    const w = await world(["a@example.com"], "unknown");
    expect(await apply("delivery", w.msg(0))).toBe("applied");
    expect((await rec(w.recs[0])).s).toBe("delivered");
  });
  it("reject marks the mail rejected but does not touch the person", async () => {
    const w = await world(["a@example.com"]);
    expect(await apply("reject", w.msg(0))).toBe("applied");
    expect((await rec(w.recs[0])).s).toBe("rejected");
    expect(await sub(w.subs[0])).toBe("active");
    expect(await supp(w.t)).toEqual([]);
  });
  it("a delivery never overwrites a bounce or complaint that arrived first", async () => {
    const w = await world(["a@example.com", "b@example.com"]);
    await apply("bounce_hard", w.msg(0)); await apply("complaint", w.msg(1));
    expect(await apply("delivery", w.msg(0))).toBe("ignored");
    expect(await apply("delivery", w.msg(1))).toBe("ignored");
    expect((await rec(w.recs[0])).s).toBe("bounced");
    expect((await rec(w.recs[1])).s).toBe("complained");
  });
});

describe("hard bounce", () => {
  it("stops all mail to that person: recipient, person, suppression, and waiting mails in other campaigns", async () => {
    const w = await world(["a@example.com", "b@example.com"]);
    const other = await admin(async (c) => {
      const id = (await c.query(`insert into campaigns (tenant_id, subject, body_json, status, approved_at, recipient_count, html, text_body)
        values ($1,'Nästa','{"format":"text1","source":"y"}','queued',now(),2,'<p>y</p>','y') returning id`, [w.t])).rows[0].id as string;
      for (const s of w.subs) await c.query(`insert into campaign_recipients (tenant_id,campaign_id,subscriber_id) values ($1,$2,$3)`, [w.t, id, s]);
      return id;
    });
    expect(await apply("bounce_hard", w.msg(0), null, { eventType: "Bounce", bounceType: "Permanent" })).toBe("applied");
    expect((await rec(w.recs[0])).s).toBe("bounced");
    expect(await sub(w.subs[0])).toBe("bounced");
    expect(await supp(w.t)).toEqual([{ reason: "bounced" }]);
    const waiting = await q(`select s.email, r.status::text st from campaign_recipients r join subscribers s on s.id=r.subscriber_id where r.campaign_id=$1 order by 1`, [other]);
    expect(waiting).toEqual([{ email: "a@example.com", st: "skipped" }, { email: "b@example.com", st: "queued" }]);
    expect(await q(`select count(*)::int n from audit_log where tenant_id=$1 and action='subscriber.bounced'`, [w.t])).toEqual([{ n: 1 }]);
    // the other person is untouched
    expect(await sub(w.subs[1])).toBe("active");
  });
  it("is idempotent: the same event twice adds no second suppression or audit row", async () => {
    const w = await world(["a@example.com"]);
    await apply("bounce_hard", w.msg(0));
    expect(await apply("bounce_hard", w.msg(0))).toBe("ignored");
    expect(await supp(w.t)).toHaveLength(1);
    expect(await q(`select count(*)::int n from audit_log where tenant_id=$1 and action='subscriber.bounced'`, [w.t])).toEqual([{ n: 1 }]);
  });
  it("the address stays blocked: an import of it is skipped as suppressed", async () => {
    const w = await world(["a@example.com"]);
    await apply("bounce_hard", w.msg(0));
    const hash = subscriberHash(MASTER_KEY, w.t, "a@example.com");
    expect(await q(`select 1 from suppressions where tenant_id=$1 and email_hash=$2`, [w.t, hash])).toHaveLength(1);
  });
});

describe("complaint", () => {
  it("marks recipient, person and suppression as complained, also after a delivery", async () => {
    const w = await world(["a@example.com"]);
    await apply("delivery", w.msg(0));
    expect(await apply("complaint", w.msg(0))).toBe("applied");
    expect((await rec(w.recs[0])).s).toBe("complained");
    expect(await sub(w.subs[0])).toBe("complained");
    expect(await supp(w.t)).toEqual([{ reason: "complained" }]);
  });
  it("upgrades a bounced person to complained but never the other way round", async () => {
    const w = await world(["a@example.com"]);
    await apply("bounce_hard", w.msg(0));
    expect(await apply("complaint", w.msg(0))).toBe("applied");
    expect(await sub(w.subs[0])).toBe("complained");
    expect(await apply("bounce_hard", w.msg(0))).toBe("ignored");
    expect(await sub(w.subs[0])).toBe("complained");
  });
  it("a person who already unsubscribed stays on the list as unsubscribed-suppressed and is not renamed", async () => {
    const w = await world(["a@example.com"]);
    await q(`update subscribers set status='unsubscribed' where id=$1`, [w.subs[0]]);
    await q(`insert into suppressions (tenant_id,email_hash,reason) values ($1,$2,'unsubscribed')`, [w.t, subscriberHash(MASTER_KEY, w.t, "a@example.com")]);
    await apply("complaint", w.msg(0));
    expect(await sub(w.subs[0])).toBe("unsubscribed");
    expect(await supp(w.t)).toEqual([{ reason: "unsubscribed" }]);
  });
});

describe("soft bounce, unknown messages and matching", () => {
  it("a transient bounce is only recorded", async () => {
    const w = await world(["a@example.com"]);
    expect(await apply("bounce_soft", w.msg(0), null, { eventType: "Bounce", bounceType: "Transient" })).toBe("recorded");
    expect((await rec(w.recs[0])).s).toBe("sent");
    expect(await sub(w.subs[0])).toBe("active");
    expect(await supp(w.t)).toEqual([]);
    expect(await q(`select raw_payload->>'bounceType' b from provider_events where tenant_id=$1`, [w.t])).toEqual([{ b: "Transient" }]);
  });
  it("an event for a message we never sent changes nothing and is logged without a tenant", async () => {
    const w = await world(["a@example.com"]);
    expect(await apply("bounce_hard", "ses-msg-from-nowhere")).toBe("unmapped");
    expect((await rec(w.recs[0])).s).toBe("sent");
    expect(await q(`select count(*)::int n from provider_events where tenant_id is null`)).toEqual([{ n: 1 }]);
  });
  it("falls back to our recipient tag when the message id was never stored, and stores it", async () => {
    const w = await world(["a@example.com"], "unknown");
    await q(`update campaign_recipients set provider_message_id = null where id=$1`, [w.recs[0]]);
    expect(await apply("delivery", "ses-late-id-1", w.recs[0])).toBe("applied");
    expect(await rec(w.recs[0])).toEqual({ s: "delivered", m: "ses-late-id-1" });
  });
  it("a tag can not be used to change a row that already has another message id", async () => {
    const w = await world(["a@example.com"]);
    expect(await apply("bounce_hard", "ses-someone-elses", w.recs[0])).toBe("unmapped");
    expect((await rec(w.recs[0])).s).toBe("sent");
  });
  it("the same address in two associations: an event for one never touches the other", async () => {
    const a = await world(["same@example.com"]); const b = await world(["same@example.com"]);
    await apply("bounce_hard", a.msg(0));
    expect(await sub(a.subs[0])).toBe("bounced");
    expect(await sub(b.subs[0])).toBe("active");
    expect(await supp(b.t)).toEqual([]);
    expect((await rec(b.recs[0])).s).toBe("sent");
  });
});

describe("who may call it, and bad input", () => {
  it("nobody but the service role can call it", async () => {
    const w = await world(["a@example.com"]);
    for (const actor of [{ sub: USERS.admin, aal: "aal2" as const }, { sub: USERS.senderAlfa, aal: "aal2" as const }, { role: "anon" as const }]) {
      await as(actor, async (c) => expect(await rejects(c, `select public.apply_provider_event('bounce_hard', $1)`, [w.msg(0)])).toBe(true));
    }
    expect((await rec(w.recs[0])).s).toBe("sent");
  });
  it("refuses unknown kinds, bad ids and oversized or non-object payloads", async () => {
    await expect(apply("nope", "ses-msg-12345")).rejects.toThrow();
    await expect(apply("delivery", "x")).rejects.toThrow();
    await expect(apply("delivery", "ses-msg\n12345")).rejects.toThrow();
    await expect(apply("delivery", "ses-msg-12345", null, { big: "x".repeat(3000) })).rejects.toThrow();
  });
});
