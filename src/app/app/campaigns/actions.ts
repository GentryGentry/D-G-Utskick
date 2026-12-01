"use server";
import { redirect } from "next/navigation";
import { requireFullAuth } from "@/lib/auth";
import { requireTenant } from "@/lib/tenant";
import { MAX_SOURCE, cleanSubject, cleanText } from "@/lib/campaign-render";

const to = (tenant: string, path: string, key?: "msg" | "err", value?: string) =>
  redirect(`${path}?tenant=${encodeURIComponent(tenant)}${key ? `&${key}=${encodeURIComponent(value ?? "")}` : ""}`);

/** Creates an empty draft and opens it. Nothing is sent anywhere in milestone 3. */
export async function createDraftAction(form: FormData) {
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireTenant(supabase, user.id, String(form.get("tenant") ?? ""));
  const { data, error } = await supabase.from("campaigns")
    .insert({ tenant_id: current.id, created_by: user.id, subject: "", body_json: { format: "text1", source: "" } })
    .select("id").single();
  if (error || !data) return to(current.id, "/app/campaigns", "err", error?.message ?? "forbidden");
  to(current.id, `/app/campaigns/${data.id}`);
}

/** Saves subject and source text of a draft. The database refuses anything that is not a draft of this association. */
export async function saveDraftAction(form: FormData) {
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireTenant(supabase, user.id, String(form.get("tenant") ?? ""));
  const id = String(form.get("id") ?? "");
  const source = cleanText(String(form.get("source") ?? ""));
  const edit = `/app/campaigns/${encodeURIComponent(id)}`;
  if (source.length > MAX_SOURCE) return to(current.id, edit, "err", "draft_too_long");
  const { data, error } = await supabase.from("campaigns")
    .update({ subject: cleanSubject(String(form.get("subject") ?? "")), body_json: { format: "text1", source } })
    .eq("id", id).eq("tenant_id", current.id).select("id");
  if (error) return to(current.id, edit, "err", error.message);
  if (!data?.length) return to(current.id, "/app/campaigns", "err", "draft_not_found");
  if (form.get("intent") === "preview") return to(current.id, `${edit}/preview`);
  to(current.id, edit, "msg", "draft_saved");
}

export async function deleteDraftAction(form: FormData) {
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireTenant(supabase, user.id, String(form.get("tenant") ?? ""));
  const { data, error } = await supabase.from("campaigns").delete().eq("id", String(form.get("id") ?? "")).eq("tenant_id", current.id).select("id");
  if (error) return to(current.id, "/app/campaigns", "err", error.message);
  if (!data?.length) return to(current.id, "/app/campaigns", "err", "draft_not_found");
  to(current.id, "/app/campaigns", "msg", "draft_deleted");
}
