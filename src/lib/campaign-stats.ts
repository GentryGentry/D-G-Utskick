// Pure helpers for the history pages (M4). No server-only imports, so they can be unit tested.
// Every recipient row is in exactly ONE status (Q2). The figures shown are the rows grouped by status, and they
// are compared with the number of rows created when the campaign was queued (campaigns.recipient_count, "Y").

export type CountRow = { campaign_id?: string; status: string; n: number };

/** Order matters: this is the order the lines are shown in. */
export const RECIPIENT_STATUSES: { key: string; label: string }[] = [
  { key: "queued", label: "Väntar i kö" },
  { key: "sending", label: "Skickas just nu" },
  { key: "sent", label: "Skickade" },
  { key: "delivered", label: "Levererade" },
  { key: "unknown", label: "Oklart (utfallet är okänt, skickas aldrig om automatiskt)" },
  { key: "bounced", label: "Studsade" },
  { key: "complained", label: "Klagomål" },
  { key: "rejected", label: "Avvisade av leverantören" },
  { key: "failed", label: "Kunde inte skickas" },
  { key: "skipped", label: "Hoppades över (avregistrerade eller spärrade innan mejlet skickades)" },
  { key: "cancelled", label: "Avbrutna (utskicket avbröts innan mejlet skickades)" },
];
const KNOWN = new Set(RECIPIENT_STATUSES.map((s) => s.key));

export const CAMPAIGN_STATUS: Record<string, string> = {
  draft: "Utkast", approved: "Godkänt", queued: "I kö", sending: "Skickas", sent: "Skickat",
  paused: "Pausat", cancelled: "Avbrutet", failed: "Misslyckat",
};

export type Summary = {
  lines: { key: string; label: string; n: number }[];
  /** Sum of all rows. */
  total: number;
  /** Y: the number of rows created when the campaign was queued. */
  expected: number;
  /** True when the lines add up to Y exactly. A page must say so loudly when this is false. */
  adds_up: boolean;
};

export function summarize(rows: CountRow[], expected: number): Summary {
  const by = new Map<string, number>();
  for (const r of rows) {
    const key = KNOWN.has(r.status) ? r.status : "other";
    by.set(key, (by.get(key) ?? 0) + Math.max(0, Math.trunc(Number(r.n) || 0)));
  }
  const lines = RECIPIENT_STATUSES.map((s) => ({ key: s.key, label: s.label, n: by.get(s.key) ?? 0 })).filter((l) => l.n > 0);
  if ((by.get("other") ?? 0) > 0) lines.push({ key: "other", label: "Övrigt (okänd status)", n: by.get("other")! });
  const total = lines.reduce((a, l) => a + l.n, 0);
  return { lines, total, expected, adds_up: total === expected };
}

/** A short version for the list of campaigns: Y, and what has happened to it so far. */
export function brief(rows: CountRow[]) {
  const n = (...keys: string[]) => rows.filter((r) => keys.includes(r.status)).reduce((a, r) => a + r.n, 0);
  return {
    sent: n("sent", "delivered"),
    waiting: n("queued", "sending"),
    problems: n("unknown", "bounced", "complained", "rejected", "failed"),
    notSent: n("skipped", "cancelled"),
  };
}

/** The sender must type the number of recipients they saw. Exact digits, nothing else counts ("tre", "114 st", "0114"). */
export function confirmMatches(typed: unknown, expected: number): boolean {
  return typeof typed === "string" && Number.isInteger(expected) && expected > 0 && typed.trim() === String(expected);
}
