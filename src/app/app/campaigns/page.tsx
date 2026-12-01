import Link from "next/link";
import { requireFullAuth } from "@/lib/auth";
import { canManage, requireMember } from "@/lib/tenant";
import { friendly, NOTICE } from "@/lib/messages";
import { createDraftAction } from "./actions";

const STATUS: Record<string, string> = { draft: "Utkast", approved: "Godkänt", queued: "I kö", sending: "Skickas", sent: "Skickat", paused: "Pausat", cancelled: "Avbrutet" };

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireMember(supabase, user.id, sp.tenant);
  const { data: rows } = await supabase.from("campaigns").select("id,subject,status,created_at")
    .eq("tenant_id", current.id).order("created_at", { ascending: false }).limit(100);
  const staff = canManage(current.role);
  return (
    <>
      <nav className="top"><Link href={`/app?tenant=${current.id}`}>← Start</Link></nav>
      <h1>Utskick: {current.name}</h1>
      <p className="muted">Här skriver och förhandsgranskar du utskick. Inget skickas härifrån än: själva sändningen byggs i nästa steg.</p>
      {sp.msg && NOTICE[sp.msg] && <p className="notice" role="status">{NOTICE[sp.msg]}</p>}
      {sp.err && <p className="error" role="alert">{friendly(sp.err)}</p>}
      {staff && (
        <form action={createDraftAction}>
          <input type="hidden" name="tenant" value={current.id} />
          <button type="submit">Nytt utskick</button>
        </form>
      )}
      <table>
        <thead><tr><th>Ämne</th><th>Status</th><th>Skapat</th><th></th></tr></thead>
        <tbody>
          {(rows ?? []).map((c) => (
            <tr key={c.id}>
              <td>{c.subject || <span className="muted">(utan ämne)</span>}</td>
              <td><span className="badge">{STATUS[c.status] ?? c.status}</span></td>
              <td>{new Date(c.created_at).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" })}</td>
              <td>
                {staff && c.status === "draft" && <><Link href={`/app/campaigns/${c.id}?tenant=${current.id}`}>Redigera</Link>{" · "}</>}
                <Link href={`/app/campaigns/${c.id}/preview?tenant=${current.id}`}>Förhandsgranska</Link>
              </td>
            </tr>
          ))}
          {!rows?.length && <tr><td colSpan={4} className="muted">Inga utskick än.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
