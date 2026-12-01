// Q3 = (c), D-033: only ACTIVE addresses with source 'form' or 'import' receive a campaign, and an import needs an attestation.
import { afterAll, describe, expect, it } from "vitest";
import { MASTER_KEY, USERS } from "./fixtures";
import { subscriberHash } from "../../src/lib/suppression";
import { admin, as, pool, rejects } from "./helpers";

afterAll(() => pool.end());
const tenant = async (slug: string) => admin(async (c) => (await c.query(`select id from tenants where slug=$1`, [slug])).rows[0].id as string);
const H = (t: string, e: string) => subscriberHash(MASTER_KEY, t, e);
const ADM = { sub: USERS.admin, aal: "aal2" as const };
const SND = { sub: USERS.senderAlfa, aal: "aal2" as const };
const aud = async (q: any, t: string) => (await q.query(`select public.campaign_audience($1) a`, [t])).rows[0].a as { eligible: number; active_left_out: number };

describe("who receives a campaign (Q3 c)", () => {
  it("counts form and import, leaves manual out, and never counts inactive, unsubscribed, bounced or complained", async () => {
    const t = await tenant("alfa");
    await as({ ...ADM, setup: `delete from subscribers where tenant_id='${t}'` }, async (q) => {
      const ins = (email: string, source: string, status: string) =>
        q.query(`insert into subscribers (tenant_id,email,email_hash,source,status) values ($1,$2,$3,$4,$5)`, [t, email, H(t, email), source, status]);
      await q.query("reset role");
      await ins("a@example.com", "import", "active");
      await ins("b@example.com", "form", "active");
      await ins("c@example.com", "manual", "active");
      await ins("d@example.com", "import", "inactive");
      await ins("e@example.com", "form", "unsubscribed");
      await ins("f@example.com", "import", "bounced");
      await ins("g@example.com", "import", "complained");
      await q.query(`set local role authenticated`);
      expect(await aud(q, t)).toEqual({ eligible: 2, active_left_out: 1 });
    });
  });

  it("an address added by hand does not count, an imported one does", async () => {
    const t = await tenant("alfa");
    await as({ ...SND, setup: `delete from subscribers where tenant_id='${t}'` }, async (q) => {
      await q.query(`select public.add_subscriber($1,'hand@example.com','x',$2)`, [t, H(t, "hand@example.com")]);
      expect(await aud(q, t)).toEqual({ eligible: 0, active_left_out: 1 });
    });
    await as({ ...ADM, setup: `delete from subscribers where tenant_id='${t}'` }, async (q) => {
      await q.query(`select public.import_subscribers($1,$2::jsonb,'INTYG-TEST-1')`, [t, JSON.stringify([{ email: "imp@example.com", hash: H(t, "imp@example.com"), tags: [] }])]);
      expect(await aud(q, t)).toEqual({ eligible: 1, active_left_out: 0 });
    });
  });
});

describe("import attestation (D-033)", () => {
  const rows = (t: string) => JSON.stringify([{ email: "att@example.com", hash: H(t, "att@example.com"), tags: [] }]);
  it("is required: missing, empty, too short, too long and multi-line references are refused", async () => {
    const t = await tenant("alfa");
    await as(ADM, async (q) => {
      for (const bad of [null, "", "  ", "ab", "x".repeat(201), "INTYG\nBcc: x"])
        expect(await rejects(q, `select public.import_subscribers($1,$2::jsonb,$3)`, [t, rows(t), bad]), String(bad)).toBe(true);
    });
  });
  it("the old two-argument function no longer exists", async () => {
    const t = await tenant("alfa");
    await as(ADM, async (q) => { expect(await rejects(q, `select public.import_subscribers($1,$2::jsonb)`, [t, rows(t)])).toBe(true); });
  });
  it("the reference is written to the audit log with the import, and no address is", async () => {
    const t = await tenant("alfa");
    await as(ADM, async (q) => {
      await q.query(`select public.import_subscribers($1,$2::jsonb,'INTYG-ALFA-2026-12-03')`, [t, rows(t)]);
      const a = (await q.query(`select target from audit_log where action='subscribers.imported' order by id desc limit 1`)).rows[0].target as string;
      expect(a).toContain("attestation=INTYG-ALFA-2026-12-03");
      expect(a).not.toContain("@");
    });
  });
});
