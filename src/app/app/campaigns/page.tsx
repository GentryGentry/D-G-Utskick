import Link from "next/link";
import { requireFullAuth } from "@/lib/auth";
import { canManage, requireMember } from "@/lib/tenant";
import { friendly, NOTICE } from "@/lib/messages";
import { brief, CAMPAIGN_STATUS as STATUS, type CountRow } from "@/lib/campaign-stats";
import { createDraftAction } from "./actions";

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireMember(supabase, user.id, sp.tenant);
  const { data: rows } = await supabase.from("campaigns").select("id,subject,status,created_at,recipient_count")
    .eq("tenant_id", current.id).order("created_at", { ascending: false }).limit(100);
  // Figures per campaign (numbers only, no addresses). If they cannot be read the list still works, without figures.
  const { data: counts } = await supabase.rpc("campaign_recipient_counts", { p_tenant: current.id });
  const byCampaign = new Map<string, CountRow[]>();
  for (const r of (counts ?? []) as (CountRow & { campaign_id: string })[]) byCampaign.set(r.campaign_id, [...(byCampaign.get(r.campaign_id) ?? []), r]);
  const staff = canManage(current.role);
  return (
    <>
      <nav className="top"><Link href={`/app?tenant=${current.id}`}>← Start</Link></nav>
      <h1>Utskick: {current.name}</h1>
      <p className="muted">Här skriver du utskick, förhandsgranskar dem, köar dem och följer hur det gick. Osäker på något? Se <Link href={`/app/hjalp?tenant=${current.id}`}>Hjälp</Link>.</p>
      {sp.msg && NOTICE[sp.msg] && <p className="notice" role="status">{NOTICE[sp.msg]}</p>}
      {sp.err && <p className="error" role="alert">{friendly(sp.err)}</p>}
      {staff && (
        <form action={createDraftAction}>
          <input type="hidden" name="tenant" value={current.id} />
          <button type="submit">Nytt utskick</button>
        </form>
      )}
      <table>
        <thead><tr><th>Ämne</th><th>Status</th><th>Skapat</th><th>Mottagare</th><th>Skickade</th><th>Väntar</th><th>Problem</th><th></th></tr></thead>
        <tbody>
          {(rows ?? []).map((c) => {
            const b = brief(byCampaign.get(c.id) ?? []);
            const queued = c.status !== "draft";
            return (
            <tr key={c.id}>
              <td>{c.subject || <span className="muted">(utan ämne)</span>}</td>
              <td><span className="badge">{STATUS[c.status] ?? c.status}</span></td>
              <td>{new Date(c.created_at).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" })}</td>
              <td>{queued ? c.recipient_count : "–"}</td>
              <td>{queued ? b.sent : "–"}</td>
              <td>{queued ? b.waiting : "–"}</td>
              <td>{queued ? b.problems : "–"}</td>
              <td>
                {queued && <><Link href={`/app/campaigns/${c.id}/status?tenant=${current.id}`}>Visa läge</Link>{" · "}</>}
                {staff && c.status === "draft" && <><Link href={`/app/campaigns/${c.id}?tenant=${current.id}`}>Redigera</Link>{" · "}</>}
                <Link href={`/app/campaigns/${c.id}/preview?tenant=${current.id}`}>Förhandsgranska</Link>
              </td>
            </tr>
            );
          })}
          {!rows?.length && <tr><td colSpan={8} className="muted">Inga utskick än.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
