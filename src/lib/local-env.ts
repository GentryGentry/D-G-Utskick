// Helpers for the local development scripts (never used by the app itself). Pure, so they can be unit tested.
import { randomBytes } from "node:crypto";

/** Reads KEY=value lines. Ignores comments and blank lines. Strips one pair of surrounding quotes. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (/^(['"]).*\1$/.test(value) && value.length >= 2) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    out[key] = value;
  }
  return out;
}

const secret = () => randomBytes(32).toString("hex");

/** What the local worker needs in .env.local. Existing values are NEVER replaced. */
export function planWorkerEnv(existing: string, make: () => string = secret) {
  const have = parseEnv(existing);
  const add: string[] = [];
  const added: string[] = [];
  const want: [string, () => string][] = [
    ["WORKER_SHARED_SECRET", make],
    ["UNSUBSCRIBE_HMAC_KEYS", () => JSON.stringify({ "1": make() })],
    ["APP_BASE_URL", () => "http://localhost:3000"],
    ["EMAIL_FROM_ADDRESS", () => "utskick@example.org"],
    ["EMAIL_PROVIDER", () => "console"],
  ];
  for (const [k, f] of want) if (!have[k]) { add.push(`${k}=${f()}`); added.push(k); }
  // These come from Supabase and are secrets: the script never invents them and never prints them.
  const missing = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"].filter((k) => !have[k]);
  const lead = existing.length === 0 || existing.endsWith("\n") ? "" : "\n";
  return { append: add.length ? `${lead}${add.join("\n")}\n` : "", added, missing };
}
