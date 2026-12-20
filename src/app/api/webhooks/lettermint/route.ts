import { NextResponse, type NextRequest } from "next/server";
import { requireEnv } from "../../../../lib/env";
import { handleLettermintRequest } from "../../../../lib/lettermint-handler";
import { createServiceDb } from "../../../../lib/supabase/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Lettermint posts here: delivered, bounces, spam complaints. Needs a valid X-Lettermint-Signature. Answers carry no details. */
export async function POST(req: NextRequest) {
  let secret: string;
  try { secret = requireEnv("LETTERMINT_WEBHOOK_SECRET"); } catch { return NextResponse.json({ error: "not_configured" }, { status: 500 }); }
  const raw = await req.text();
  if (raw.length > 200_000) return NextResponse.json({ error: "too_large" }, { status: 413 });
  const out = await handleLettermintRequest(raw, { signature: req.headers.get("x-lettermint-signature"), secret, db: createServiceDb() });
  return NextResponse.json({ ok: out.ok }, { status: out.status });
}
