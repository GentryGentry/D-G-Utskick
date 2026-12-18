// Creates (or lists) the Brevo webhook that reports delivery, bounces and complaints to /api/webhooks/brevo.
// Reads BREVO_API_KEY, BREVO_WEBHOOK_TOKEN and APP_BASE_URL from .env.local or the environment. Never prints the key or the token.
// Usage: npm run brevo:webhook -- list      (shows existing webhooks: id, url, events)
//        npm run brevo:webhook -- create    (creates the webhook with the bearer token)
// Event names below follow Brevo's API; if Brevo answers with an error, the message is printed as is and nothing is created.
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "../src/lib/local-env";

const env = { ...parseEnv(existsSync(".env.local") ? readFileSync(".env.local", "utf8") : ""), ...process.env } as Record<string, string | undefined>;
const key = env.BREVO_API_KEY, token = env.BREVO_WEBHOOK_TOKEN, base = (env.APP_BASE_URL ?? "").replace(/\/+$/, "");
const cmd = process.argv[2];
const API = "https://api.brevo.com/v3/webhooks";

async function main() {
  if (cmd !== "list" && cmd !== "create") { console.error("Använd: npm run brevo:webhook -- list   eller   npm run brevo:webhook -- create"); process.exit(1); }
  if (!key) { console.error("BREVO_API_KEY saknas i .env.local."); process.exit(1); }
  if (cmd === "list") {
    const res = await fetch(`${API}?type=transactional`, { headers: { "api-key": key, accept: "application/json" } });
    if (!res.ok) { console.error(`Brevo svarade ${res.status}: ${(await res.text()).slice(0, 300)}`); process.exit(1); }
    const j = (await res.json()) as { webhooks?: { id: number; url: string; events: string[] }[] };
    for (const w of j.webhooks ?? []) console.log(`#${w.id} ${w.url} [${w.events.join(", ")}]`);
    if (!j.webhooks?.length) console.log("Inga webhooks finns.");
    return;
  }
  if (!token || token.length < 24) { console.error("BREVO_WEBHOOK_TOKEN saknas eller är kortare än 24 tecken."); process.exit(1); }
  if (!/^https:\/\/[^/]+$/.test(base)) { console.error("APP_BASE_URL måste vara en https-adress utan sökväg (t.ex. https://utskick.danielssongentry.se)."); process.exit(1); }
  const res = await fetch(API, {
    method: "POST",
    headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      url: `${base}/api/webhooks/brevo`, description: "D&G Utskick: leverans, studs och klagomål", type: "transactional",
      events: ["delivered", "hardBounce", "softBounce", "spam", "blocked", "invalid"],
      auth: { type: "bearer", token },
    }),
  });
  if (!res.ok) { console.error(`Brevo svarade ${res.status}: ${(await res.text()).slice(0, 300)}`); process.exit(1); }
  console.log("Webhooken är skapad. Kör `npm run brevo:webhook -- list` för att se den.");
}
main().catch(() => { console.error("Kunde inte nå Brevo."); process.exit(1); });
