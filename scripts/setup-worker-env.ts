// Adds what the local sending worker needs to .env.local. Never replaces a value that is already there and never
// prints a secret. Usage: npm run setup:worker-env
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { planWorkerEnv } from "../src/lib/local-env";

const file = ".env.local";
const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
const plan = planWorkerEnv(existing);
if (plan.append) appendFileSync(file, plan.append, "utf8");
console.log(plan.added.length ? `Lade till i ${file}: ${plan.added.join(", ")}` : `Inget att lägga till i ${file}: allt fanns redan.`);
if (plan.missing.length) {
  console.log(`\nSAKNAS fortfarande i ${file} (hämtas från Supabase, klistras aldrig in i chatten):\n  ${plan.missing.join("\n  ")}`);
  process.exitCode = 1;
} else console.log("\nAllt som behövs finns i .env.local. Starta om `npm run dev` om den redan kör.");
