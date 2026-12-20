import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFullAuth } from "@/lib/auth";
import { canManage, requireMember } from "@/lib/tenant";
import { friendly, NOTICE } from "@/lib/messages";
import { CAMPAIGN_STATUS, summarize, type CountRow } from "@/lib/campaign-stats";
import { setCampaignStateAction } from "../../actions";

const WHAT: Record<string, string> = {
  queued: "Utskicket väntar på att skickas. Ladda om sidan för att se läget.",
  sending: "Utskicket skickas just nu. Ladda om sidan för att se läget.",
  paused: "Utskicket är pausat. Inget mer skickas förrän det återupptas.",
  sent: "Alla mejl är skickade eller hoppade över. Utskicket är klart.",
  cancelled: "Utskicket är avbrutet. Det som inte hunnit skickas skickas aldrig.",
  failed: "Utskicket misslyckades. Kontakta D&G.",
};

/** One campaign after it was queued: where it stands, and figures that always add up to the number of recipients. */
export default async function CampaignStatus({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireMember(supabase, user.id, sp.tenant);
  const { data: c } = await supabase.from("campaigns").select("id,subject,status,recipient_count,approved_at,sent_at,created_at").eq("id", id).eq("tenant_id", current.id).maybeSingle();
  if (!c) notFound();
  const { data: rows, error } = await supabase.rpc("campaign_recipient_counts", { p_tenant: current.id, p_campaign: c.id });
  const summary = error ? null : summarize((rows ?? []) as CountRow[], c.recipient_count);
  const staff = canManage(current.role);
  const base = `?tenant=${current.id}`;
  const time = (d: string | null) => (d ? new Date(d).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" }) : "–");
  const hidden = <><input type="hidden" name="tenant" value={current.id} /><input type="hidden" name="id" value={c.id} /></>;

  return (
    <>
      <nav className="top"><Link href={`/app/campaigns${base}`}>← Utskick</Link><Link href={`/app/campaigns/${c.id}/status${base}`}>Uppdatera</Link></nav>
      <h1>{c.subject || "(utan ämne)"}</h1>
      <p>Förening: <strong>{current.name}</strong> · Läge: <span className="badge">{CAMPAIGN_STATUS[c.status] ?? c.status}</span></p>
      {sp.msg && NOTICE[sp.msg] && <p className="notice" role="status">{NOTICE[sp.msg]}</p>}
      {sp.err && <p className="error" role="alert">{friendly(sp.err)}</p>}
      <p className="muted">{WHAT[c.status] ?? ""} Köat: {time(c.approved_at)}. Klart: {time(c.sent_at)}.</p>

      {c.status === "draft" ? (
        <p>Det här är ett utkast och har inga mottagare än. <Link href={`/app/campaigns/${c.id}/preview${base}`}>Förhandsgranska</Link></p>
      ) : !summary ? (
        <p className="error" role="alert">Siffrorna kunde inte hämtas. Ladda om sidan.</p>
      ) : (
        <>
          <table>
            <thead><tr><th>Vad som hänt</th><th>Antal</th></tr></thead>
            <tbody>
              {summary.lines.map((l) => <tr key={l.key}><td>{l.label}</td><td>{l.n}</td></tr>)}
              <tr><th scope="row">Summa</th><th>{summary.total}</th></tr>
              <tr><th scope="row">Mottagare när utskicket köades</th><th>{summary.expected}</th></tr>
            </tbody>
          </table>
          {summary.adds_up
            ? <p className="muted">Siffrorna går ihop: varje mottagare är i exakt ett läge.</p>
            : <p className="error" role="alert">Siffrorna går inte ihop ({summary.total} av {summary.expected}). Kontakta D&amp;G innan du litar på dem.</p>}
          <p className="muted">Inga adresser visas här. &quot;Skickade&quot; betyder att mejlet lämnat vårt system. "Levererade" betyder att mottagarens mejlserver tog emot det. Siffrorna uppdateras av sig själva, ofta inom någon minut.</p>
        </>
      )}

      {staff && ["queued", "sending"].includes(c.status) && (
        <form action={setCampaignStateAction}>{hidden}<input type="hidden" name="action" value="pause" /><button type="submit" className="secondary">Pausa utskicket</button></form>
      )}
      {staff && c.status === "paused" && (
        <form action={setCampaignStateAction}>{hidden}<input type="hidden" name="action" value="resume" /><button type="submit">Återuppta utskicket</button></form>
      )}
      {staff && ["queued", "sending", "paused"].includes(c.status) && (
        <details style={{ marginTop: "1.5rem" }}>
          <summary>Avbryt utskicket</summary>
          <form action={setCampaignStateAction}>
            {hidden}<input type="hidden" name="action" value="cancel" />
            <label className="check"><input type="checkbox" name="confirm_cancel" value="yes" /> Ja, avbryt. Mejl som inte hunnit skickas skickas aldrig, och det går inte att ångra.</label>
            <button type="submit" className="danger">Avbryt utskicket</button>
          </form>
        </details>
      )}
    </>
  );
}
