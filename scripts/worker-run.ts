// Runs the local sending worker until nothing is left to send. Needs `npm run dev` running in another window.
// Writes mails as files in .outbox (ConsoleProvider). Prints counts only, never an address.
// Usage: npm run worker:run
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "../src/lib/local-env";

const env = { ...parseEnv(existsSync(".env.local") ? readFileSync(".env.local", "utf8") : ""), ...process.env } as Record<string, string | undefined>;
const base = (env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const secret = env.WORKER_SHARED_SECRET;
if (!secret) { console.error("WORKER_SHARED_SECRET saknas. Kör först: npm run setup:worker-env"); process.exit(1); }
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) { console.error(`Det här skriptet körs bara mot localhost, inte mot ${base}.`); process.exit(1); }

async function main() {
  const total = { frozen: 0, claimed: 0, sent: 0, rejected: 0, failed: 0, unknown: 0, finished: 0, errors: 0 };
  for (let round = 1; round <= 100; round++) {
    let res: Response;
    try { res = await fetch(`${base}/api/worker`, { method: "POST", headers: { authorization: `Bearer ${secret}` } }); }
    catch { console.error(`Kunde inte nå ${base}. Kör \`npm run dev\` i ett annat fönster först.`); process.exit(1); }
    if (!res.ok) { console.error(`Arbetaren svarade ${res.status}. Kontrollera .env.local (SUPABASE_SERVICE_ROLE_KEY, UNSUBSCRIBE_HMAC_KEYS, WORKER_SHARED_SECRET) och starta om \`npm run dev\`.`); process.exit(1); }
    const r = (await res.json()) as typeof total;
    for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k] ?? 0;
    console.log(`Omgång ${round}: hämtade ${r.claimed}, skickade ${r.sent}, avvisade ${r.rejected}, oklara ${r.unknown}, misslyckade ${r.failed}, klara utskick ${r.finished}`);
    if (!r.claimed && !r.frozen) break;
  }
  console.log(`\nSammanlagt: skickade ${total.sent}, avvisade ${total.rejected}, oklara ${total.unknown}, misslyckade ${total.failed}, utskick som blev klara ${total.finished}, fel ${total.errors}.`);
  console.log("Mejlen ligger som filer i mappen .outbox.");
}
main();
