import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireFullAuth } from "@/lib/auth";
import { requireTenant } from "@/lib/tenant";
import { friendly } from "@/lib/messages";
import { queueCampaignAction } from "../../actions";

/** The last step before a campaign is queued: who, how many, from whom. The sender types the number to confirm. */
export default async function ConfirmCampaign({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireTenant(supabase, user.id, sp.tenant);
  const { data: c } = await supabase.from("campaigns").select("id,subject,status,body_json").eq("id", id).eq("tenant_id", current.id).maybeSingle();
  if (!c) notFound();
  if (c.status !== "draft") redirect(`/app/campaigns/${id}/status?tenant=${current.id}`);

  const [{ data: tenant }, audience] = await Promise.all([
    supabase.from("tenants").select("name,sender_name,reply_to,footer_text,daily_send_limit").eq("id", current.id).maybeSingle(),
    supabase.rpc("campaign_audience", { p_tenant: current.id }),
  ]);
  const aud = audience.error ? null : (audience.data as { eligible: number; active_left_out: number } | null);
  const eligible = aud?.eligible ?? 0;
  const source = typeof c.body_json?.source === "string" ? c.body_json.source : "";
  const problems: string[] = [];
  if (!c.subject.trim()) problems.push("Ämnesraden är tom.");
  if (!source.trim()) problems.push("Texten är tom.");
  if (aud && eligible === 0) problems.push("Det finns inga mottagare.");
  if (tenant && eligible > tenant.daily_send_limit) problems.push(`Utskicket (${eligible} mejl) är större än föreningens dagsgräns (${tenant.daily_send_limit} mejl per dygn) och skulle avvisas. Kontakta D&G om gränsen ska höjas.`);
  const blocked = problems.length > 0 || !aud;
  const back = `/app/campaigns/${c.id}/preview?tenant=${current.id}`;

  return (
    <>
      <nav className="top"><Link href={back}>← Förhandsgranskning</Link></nav>
      <h1>Bekräfta utskicket</h1>
      {sp.err && <p className="error" role="alert">{friendly(sp.err)}</p>}
      <table>
        <tbody>
          <tr><th scope="row">Förening</th><td><strong>{current.name}</strong></td></tr>
          <tr><th scope="row">Ämne</th><td>{c.subject || <span className="muted">(saknas)</span>}</td></tr>
          <tr><th scope="row">Avsändare</th><td>{tenant?.sender_name ?? "?"}</td></tr>
          <tr><th scope="row">Svar går till</th><td>{tenant?.reply_to ?? "?"}</td></tr>
          <tr><th scope="row">Antal mottagare</th><td><strong>{aud ? eligible : "kunde inte hämtas"}</strong></td></tr>
          <tr><th scope="row">Dagsgräns</th><td>{tenant ? `${tenant.daily_send_limit} mejl per dygn` : "?"}</td></tr>
        </tbody>
      </table>
      <p className="muted">
        Mottagare är aktiva adresser som kommer från anmälan eller en intygad import. Avregistrerade, studsade och avaktiverade får inget.
        {aud && aud.active_left_out > 0 && <> <strong>{aud.active_left_out} aktiva adresser får inget utskick</strong> eftersom de lades till för hand.</>}
      </p>
      {!(tenant?.footer_text ?? "").trim() && <p className="error" role="alert">Föreningen har ingen sidfot inställd. Utskicket får ändå en avregistreringslänk, men be D&G fylla i sidfoten.</p>}
      {problems.length > 0 && <div className="error" role="alert"><strong>Det går inte att köa än:</strong><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      {!blocked && (
        <form action={queueCampaignAction}>
          <input type="hidden" name="tenant" value={current.id} />
          <input type="hidden" name="id" value={c.id} />
          <input type="hidden" name="expected" value={eligible} />
          <p>När du köar går utskicket till <strong>{eligible}</strong> personer i <strong>{current.name}</strong>. Det går inte att ta tillbaka mejl som hunnit skickas, men du kan pausa eller avbryta det som väntar.</p>
          <label htmlFor="typed">Skriv antalet mottagare ({eligible}) för att bekräfta</label>
          <input id="typed" name="typed" inputMode="numeric" autoComplete="off" required pattern="[0-9]+" />
          <button type="submit">Köa utskicket</button>
        </form>
      )}
    </>
  );
}
