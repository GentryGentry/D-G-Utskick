import Link from "next/link";
import { notFound } from "next/navigation";
import { requireFullAuth } from "@/lib/auth";
import { canManage, requireMember } from "@/lib/tenant";
import { previewDocument, renderBody } from "@/lib/campaign-render";

export default async function PreviewCampaign({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireMember(supabase, user.id, sp.tenant);
  const { data: c } = await supabase.from("campaigns").select("id,subject,status,body_json").eq("id", id).eq("tenant_id", current.id).maybeSingle();
  if (!c) notFound();
  const staff = canManage(current.role);
  const mobile = sp.view === "mobile";

  // Always rendered from the stored source text, here, on the server. Nothing the user could have written
  // into an html column is ever shown (and users cannot write those columns, migration 0008).
  const source = typeof c.body_json?.source === "string" ? c.body_json.source : "";
  const body = renderBody(source);
  const [{ data: tenant }, audience] = await Promise.all([
    supabase.from("tenants").select("name,footer_text").eq("id", current.id).maybeSingle(),
    staff ? supabase.rpc("campaign_audience", { p_tenant: current.id }) : Promise.resolve({ data: null, error: null }),
  ]);
  const doc = previewDocument({ bodyHtml: body.html, footerText: tenant?.footer_text ?? "", associationName: tenant?.name ?? current.name });

  const warnings = [...body.warnings];
  if (!c.subject.trim()) warnings.push("Ämnesraden är tom.");
  if (!source.trim()) warnings.push("Texten är tom.");
  if (!(tenant?.footer_text ?? "").trim()) warnings.push("Föreningen har ingen sidfot inställd. Be D&G fylla i den innan något skickas på riktigt.");

  const base = `/app/campaigns/${c.id}/preview?tenant=${current.id}`;
  return (
    <>
      <nav className="top">
        <Link href={`/app/campaigns?tenant=${current.id}`}>← Utskick</Link>
        {staff && c.status === "draft" && <Link href={`/app/campaigns/${c.id}?tenant=${current.id}`}>Redigera</Link>}
      </nav>
      <h1>Förhandsgranskning</h1>
      <p>Förening: <strong>{current.name}</strong> · Ämne: <strong>{c.subject || "(saknas)"}</strong></p>
      {warnings.length > 0 && (
        <div className="error" role="alert"><strong>Kontrollera innan det skickas:</strong>
          <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      {staff && (
        <p className="muted">
          {audience.error || audience.data === null
            ? "Antal mottagare kunde inte hämtas."
            : <>Skulle nå <strong>{(audience.data as { eligible: number }).eligible}</strong> adresser i {current.name}: aktiva adresser som kommer från anmälan eller en intygad import. Avregistrerade, studsade och avaktiverade räknas aldrig med.
              {(audience.data as { active_left_out: number }).active_left_out > 0 && <> <strong>{(audience.data as { active_left_out: number }).active_left_out} aktiva adresser får inget utskick</strong> eftersom de lades till för hand. Kontakta D&amp;G om de ska med.</>}</>}
        </p>
      )}
      <p className="row">
        <Link href={base}>{mobile ? "Datorvy" : <strong>Datorvy</strong>}</Link>
        <Link href={`${base}&view=mobile`}>{mobile ? <strong>Mobilvy</strong> : "Mobilvy"}</Link>
      </p>
      <iframe title="Förhandsgranskning av utskicket" sandbox="" srcDoc={doc}
        style={{ width: mobile ? 375 : "100%", maxWidth: "100%", height: 640, border: "1px solid var(--line)", borderRadius: 6, background: "#fff" }} />
      <p className="muted">Länkarna fungerar inte i förhandsgranskningen, med flit. Avregistreringslänken skapas för varje mottagare när utskicket skickas.</p>
      <details><summary>Textversion (för mejlprogram utan HTML)</summary><pre style={{ whiteSpace: "pre-wrap" }}>{body.text || "(tom)"}</pre></details>
      {staff && c.status === "draft" && <p><Link className="btn" href={`/app/campaigns/${c.id}/confirm?tenant=${current.id}`}>Gå vidare och köa utskicket</Link></p>}
      {c.status !== "draft" && <p><Link href={`/app/campaigns/${c.id}/status?tenant=${current.id}`}>Visa utskickets läge</Link></p>}
    </>
  );
}
