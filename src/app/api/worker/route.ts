import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { requireEnv } from "../../../lib/env";
import { createProvider } from "../../../lib/mail/provider";
import { createServiceDb } from "../../../lib/supabase/service";
import { parseKeys } from "../../../lib/unsubscribe-token";
import { runWorkerOnce } from "../../../lib/worker";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const sha = (s: string) => createHash("sha256").update(s).digest();

/** Called on a timer (every minute) with the shared secret. Sends a small batch and answers with counts only. */
export async function POST(req: NextRequest) {
  let secret: string;
  try { secret = requireEnv("WORKER_SHARED_SECRET"); } catch { return NextResponse.json({ error: "not_configured" }, { status: 500 }); }
  if (secret.length < 32) return NextResponse.json({ error: "not_configured" }, { status: 500 });
  const header = req.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!given || !timingSafeEqual(sha(given), sha(secret))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const result = await runWorkerOnce({
      db: createServiceDb(),
      provider: createProvider(process.env.EMAIL_PROVIDER),
      baseUrl: requireEnv("APP_BASE_URL"),
      keys: parseKeys(process.env.UNSUBSCRIBE_HMAC_KEYS),
      fromAddress: requireEnv("EMAIL_FROM_ADDRESS"),
    });
    return NextResponse.json(result);
  } catch (e) {
    console.error("[worker] failed:", e instanceof Error ? e.message : "error");   // never a mail address in a log
    return NextResponse.json({ error: "worker_failed" }, { status: 500 });
  }
}
