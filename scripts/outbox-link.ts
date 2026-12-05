// Dev only: shows the unsubscribe link of one mail in .outbox (ConsoleProvider writes fictional addresses only).
// Usage: npm run outbox:link          (the oldest mail)     npm run outbox:link -- 5     (the 5th oldest)
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = ".outbox";
if (!existsSync(dir)) { console.error("Mappen .outbox finns inte än. Kör utskicket först (npm run worker:run)."); process.exit(1); }
const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
if (!files.length) { console.error("Inga mejl i .outbox."); process.exit(1); }
const n = Math.min(Math.max(parseInt(process.argv[2] ?? "1", 10) || 1, 1), files.length);
const mail = JSON.parse(readFileSync(join(dir, files[n - 1]), "utf8")) as { to: string; subject: string; headers: Record<string, string> };
const link = /<([^>]+)>/.exec(mail.headers["List-Unsubscribe"] ?? "")?.[1];
console.log(`Mejl ${n} av ${files.length}`);
console.log(`Till: ${mail.to}  (påhittad adress, bara för utveckling)`);
console.log(`Fil: ${files[n - 1]}`);
console.log(`Ämne: ${mail.subject}`);
console.log(`Avanmälningslänk:\n${link ?? "(saknas!)"}`);
