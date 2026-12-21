import EditorToolbar from "@/components/EditorToolbar";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireFullAuth } from "@/lib/auth";
import { requireTenant } from "@/lib/tenant";
import { friendly, NOTICE } from "@/lib/messages";
import { MAX_SOURCE, MAX_SUBJECT } from "@/lib/campaign-render";
import { deleteDraftAction, saveDraftAction } from "../actions";

export default async function EditCampaign({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireTenant(supabase, user.id, sp.tenant);
  const { data: c } = await supabase.from("campaigns").select("id,subject,status,body_json").eq("id", id).eq("tenant_id", current.id).maybeSingle();
  if (!c) notFound();
  if (c.status !== "draft") redirect(`/app/campaigns/${id}/preview?tenant=${current.id}`);
  const source = typeof c.body_json?.source === "string" ? c.body_json.source : "";
  return (
    <>
      <nav className="top"><Link href={`/app/campaigns?tenant=${current.id}`}>← Utskick</Link></nav>
      <h1>Skriv utskick</h1>
      <p className="muted">Förening: <strong>{current.name}</strong>. Det här är ett utkast. Inget skickas förrän du köar det och bekräftar.</p>
      {sp.msg && NOTICE[sp.msg] && <p className="notice" role="status">{NOTICE[sp.msg]}</p>}
      {sp.err && <p className="error" role="alert">{friendly(sp.err)}</p>}
      <form action={saveDraftAction}>
        <input type="hidden" name="tenant" value={current.id} /><input type="hidden" name="id" value={c.id} />
        <label htmlFor="subject">Ämne</label>
        <input id="subject" name="subject" defaultValue={c.subject} maxLength={MAX_SUBJECT} />
        <label htmlFor="source">Text</label>
        <EditorToolbar />
        <textarea id="source" name="source" rows={18} maxLength={MAX_SOURCE} defaultValue={source}
          style={{ width: "100%", padding: ".7rem", font: "inherit", border: "1px solid var(--line)", borderRadius: 0, background: "var(--field)", color: "inherit" }} />
        <details>
          <summary>Så här skriver du (du behöver inte kunna något av detta)</summary>
          <pre className="muted">{`# Stor rubrik
## Mindre rubrik

Vanlig text. **Fet stil** går att använda.
En ny rad direkt under blir en radbrytning.

- punkt i en lista
- en till

1. numrerad lista
2. nästa

[Länktext](https://exempel.se)

Tom rad = nytt stycke. Bilder går inte att lägga in.
Sidfot och avregistreringslänk läggs till automatiskt.`}</pre>
        </details>
        <div className="row">
          <button type="submit" name="intent" value="preview">Spara och förhandsgranska</button>
          <button type="submit" name="intent" value="save" className="secondary">Spara</button>
        </div>
      </form>
      <form action={deleteDraftAction} style={{ marginTop: "2rem" }}>
        <input type="hidden" name="tenant" value={current.id} /><input type="hidden" name="id" value={c.id} />
        <button type="submit" className="small danger">Ta bort utkastet</button>
      </form>
    </>
  );
}
