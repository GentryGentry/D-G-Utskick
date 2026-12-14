import { renderBody } from "./campaign-render";
import { composeMail, type ClaimedRow } from "./mail/compose";
import { type EmailProvider } from "./mail/provider";
import { type TokenKeys } from "./unsubscribe-token";

// The sending worker (D-002, D-006). Pure orchestration: all state lives in the database functions of
// migration 0012, so two workers at once, a crash, or a restart cannot send anything twice.

export interface WorkerDb { rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>; }

export type WorkerResult = { frozen: number; claimed: number; sent: number; rejected: number; failed: number; unknown: number; finished: number; errors: number };

export async function runWorkerOnce(deps: {
  db: WorkerDb; provider: EmailProvider; baseUrl: string; keys: TokenKeys; fromAddress: string; batch?: number;
}): Promise<WorkerResult> {
  const { db, provider } = deps;
  const res: WorkerResult = { frozen: 0, claimed: 0, sent: 0, rejected: 0, failed: 0, unknown: 0, finished: 0, errors: 0 };

  // 1. Freeze content for campaigns that were queued but not yet rendered. The server renders from the stored
  //    source text with the same renderer as the preview, so a user can never supply the HTML that is sent.
  const toFreeze = await db.rpc<{ campaign_id: string; body_source: string | null }[]>("worker_campaigns_to_freeze", { p_limit: 20 });
  for (const c of toFreeze ?? []) {
    try {
      const r = renderBody(c.body_source ?? "");
      await db.rpc("freeze_campaign_content", { p_campaign: c.campaign_id, p_html: r.html, p_text: r.text });
      res.frozen++;
    } catch { res.errors++; }
  }

  // 2. Claim a batch. From here on every row is 'sending' in the database BEFORE any mail leaves.
  const rows = (await db.rpc<ClaimedRow[]>("claim_recipients", { p_limit: deps.batch ?? 20 })) ?? [];
  res.claimed = rows.length;

  // 3. Send one by one and record the outcome.
  for (const row of rows) {
    let status: "sent" | "rejected" | "failed" | "unknown";
    let messageId: string | null = null;
    let mail;
    try { mail = composeMail(row, { baseUrl: deps.baseUrl, keys: deps.keys, fromAddress: deps.fromAddress }); }
    catch { mail = null; }
    if (!mail) status = "failed";                       // never reached the provider
    else {
      try {
        const out = await provider.send(mail);
        if (out.ok) { status = "sent"; messageId = out.messageId; }
        else status = "rejected";                       // provider refused, nothing went out
      } catch (e) {
        // Error NAME only (for example AccessDenied): never the message, which can contain an address.
        console.error(`[worker] provider threw (${e instanceof Error ? e.name : "unknown"}), recorded as unknown`);
        status = "unknown";                             // we cannot know. Never retried automatically.
      }
    }
    res[status === "sent" ? "sent" : status]++;
    try { await db.rpc("complete_recipient", { p_id: row.recipient_id, p_status: status, p_message_id: messageId }); }
    catch { res.errors++; }                             // the row stays 'sending' and becomes 'unknown' after 10 minutes
  }

  // 4. Close campaigns with nothing left to send.
  try { res.finished = await db.rpc<number>("finish_campaigns"); } catch { res.errors++; }
  return res;
}
