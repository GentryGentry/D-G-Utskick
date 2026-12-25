"use server";
import { redirect } from "next/navigation";
import { requireFullAuth } from "@/lib/auth";
import { requireTenant } from "@/lib/tenant";
import { MAX_SOURCE, cleanSubject, cleanText, renderBody } from "@/lib/campaign-render";
import { confirmMatches } from "@/lib/campaign-stats";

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

/**
 * Queues a campaign. The sender has seen a number on the confirmation page and typed it. Three things must agree:
 * what they typed, what the page showed (hidden field) and what the database counts right now. The database makes
 * the final decision in one transaction (queue_campaign): staff, accepted terms, two-step login, daily limit,
 * and "the list did not change". Nothing is sent here: the worker sends (D-035).
 */
export async function queueCampaignAction(form: FormData) {
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireTenant(supabase, user.id, String(form.get("tenant") ?? ""));
  const id = String(form.get("id") ?? "");
  const confirm = `/app/campaigns/${encodeURIComponent(id)}/confirm`;
  const shown = Number(String(form.get("expected") ?? ""));
  if (!Number.isInteger(shown) || shown <= 0) return to(current.id, confirm, "err", "bad_count");
  if (!confirmMatches(form.get("typed"), shown)) return to(current.id, confirm, "err", "confirm_mismatch");
  // The worker renders the text later. A text that cannot be rendered would stay queued without ever being sent
  // (security audit 25 Dec), so it is tried here first.
  const { data: draft } = await supabase.from("campaigns").select("body_json").eq("id", id).eq("tenant_id", current.id).maybeSingle();
  try { renderBody(typeof draft?.body_json?.source === "string" ? draft.body_json.source : ""); }
  catch { return to(current.id, confirm, "err", "render_failed"); }
  const { data, error } = await supabase.rpc("queue_campaign", { p_tenant: current.id, p_campaign: id, p_expected_count: shown });
  if (error) return to(current.id, confirm, "err", error.message);
  const already = (data as { already_queued?: boolean } | null)?.already_queued === true;
  to(current.id, `/app/campaigns/${encodeURIComponent(id)}/status`, "msg", already ? "already_queued" : "queued");
}

/** Pause, resume or cancel. Cancelling is final, so it needs its own tick box. */
export async function setCampaignStateAction(form: FormData) {
  const { supabase, user } = await requireFullAuth();
  const { current } = await requireTenant(supabase, user.id, String(form.get("tenant") ?? ""));
  const id = String(form.get("id") ?? "");
  const action = String(form.get("action") ?? "");
  const status = `/app/campaigns/${encodeURIComponent(id)}/status`;
  if (!["pause", "resume", "cancel"].includes(action)) return to(current.id, status, "err", "bad_state");
  if (action === "cancel" && form.get("confirm_cancel") !== "yes") return to(current.id, status, "err", "confirm_cancel");
  const { error } = await supabase.rpc("set_campaign_state", { p_campaign: id, p_action: action });
  if (error) return to(current.id, status, "err", error.message);
  to(current.id, status, "msg", action === "pause" ? "paused" : action === "resume" ? "resumed" : "cancelled");
}
