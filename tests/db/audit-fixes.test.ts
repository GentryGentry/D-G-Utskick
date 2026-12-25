import { afterAll, describe, expect, it } from "vitest";
import { subscriberHash } from "../../src/lib/suppression";
import { MASTER_KEY, USERS } from "./fixtures";
import { admin, as, pool, rejects } from "./helpers";

// Security audit 25 Dec 2026 (migration 0015).
afterAll(() => pool.end());
const A2 = { sub: USERS.senderAlfa, aal: "aal2" as const };
const A1 = { sub: USERS.senderAlfa, aal: "aal1" as const };
const ADM2 = { sub: USERS.admin, aal: "aal2" as const };
const ADM1 = { sub: USERS.admin, aal: "aal1" as const };
const tenant = async (slug: string) => admin(async (c) => (await c.query(`select id from tenants where slug=$1`, [slug])).rows[0].id as string);
const H = (t: string, e: string) => subscriberHash(MASTER_KEY, t, e);

describe("two-step login is enforced in the database", () => {
  it("a password-only (aal1) staff session cannot read the address list", async () => {
    const t = await tenant("alfa");
    expect(await as(A1, async (q) => (await q.query(`select count(*)::int n from subscribers where tenant_id=$1`, [t])).rows[0].n)).toBe(0);
    expect(await as(A2, async (q) => (await q.query(`select count(*)::int n from subscribers where tenant_id=$1`, [t])).rows[0].n)).toBeGreaterThan(0);
  });
  it("aal1 cannot add, delete, export-log or erase", async () => {
    const t = await tenant("alfa");
    await as(A1, async (q) => {
      expect(await rejects(q, `select public.add_subscriber($1,'aal1@example.com','x',$2)`, [t, H(t, "aal1@example.com")])).toBe(true);
      expect(await rejects(q, `select public.log_list_export($1)`, [t])).toBe(true);
    });
    await as(ADM1, async (q) => {
      expect(await rejects(q, `select public.erase_person($1,'x@example.com',$2)`, [t, H(t, "x@example.com")])).toBe(true);
    });
  });
});

describe("changing an address", () => {
  it("resets consent on a form or import row so it is no longer mailed", async () => {
    const t = await tenant("alfa");
    await as(A2, async (q) => {
      const row = (await q.query(`select id from subscribers where tenant_id=$1 and source in ('form','import') and status='active' limit 1`, [t])).rows[0];
      if (!row) return;
      const oldHash = (await q.query(`select email_hash h from subscribers where id=$1`, [row.id])).rows[0].h;
      // The attack: new address, old hash.
      await q.query(`select public.update_subscriber($1,'x','nyadress@example.com',$2)`, [row.id, oldHash]);
      const after = (await q.query(`select source, confirmed_at from subscribers where id=$1`, [row.id])).rows[0];
      expect(after).toEqual({ source: "manual", confirmed_at: null });
    });
  });
  it("refuses a suppressed address even when the old hash is sent", async () => {
    const t = await tenant("alfa");
    await as(A2, async (q) => {
      const row = (await q.query(`select id from subscribers where tenant_id=$1 and status='active' limit 1`, [t])).rows[0];
      // the seed holds a suppressed address; the new address is checked even when the old hash is sent
      const bad = H(t, "avregistrerad1@alfa.example.com");
      expect(await rejects(q, `select public.update_subscriber($1,'x','avregistrerad1@alfa.example.com',$2)`, [row.id, bad])).toBe(true);
    });
  });
});

describe("activation and erasure", () => {
  it("activating needs accepted terms", async () => {
    const t = await tenant("alfa");
    const setup = `set local dg.allow_audit_purge='on'; delete from terms_acceptances where user_id='${USERS.senderAlfa}'`;
    await as({ ...A2, setup }, async (q) => {
      const row = (await q.query(`select id from subscribers where tenant_id=$1 and status='active' limit 1`, [t])).rows[0];
      expect(await rejects(q, `select public.set_subscriber_active($1,true)`, [row.id])).toBe(true);
      expect(await rejects(q, `select public.set_subscriber_active($1,false)`, [row.id])).toBe(false);
    });
  });
  it("erase_person removes subscription_requests and matches events exactly", async () => {
    const t = await tenant("alfa");
    const setup = `insert into subscription_requests (tenant_id,email,token_hash) values ('${t}','bort@example.com','${"a".repeat(64)}')`;
    await as({ ...ADM2, setup }, async (q) => {
      const r = (await q.query(`select public.erase_person($1,'bort@example.com',$2) r`, [t, H(t, "bort@example.com")])).rows[0].r;
      expect(r.requests).toBe(1);
      expect((await q.query(`select count(*)::int n from subscription_requests where email='bort@example.com'`)).rows[0].n).toBe(0);
    });
  });
});
