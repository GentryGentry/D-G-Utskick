import { NextResponse, type NextRequest } from "next/server";
import { requireEnv } from "../../../../lib/env";
import { handleSnsRequest } from "../../../../lib/sns-handler";
import { createServiceDb } from "../../../../lib/supabase/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Amazon SNS posts here: bounces, complaints and delivery receipts from SES. Every message is signature-checked
 *  and must come from OUR topic before anything is read from it. Answers carry no details. */
export async function POST(req: NextRequest) {
  let topic: string;
  try { topic = requireEnv("SNS_TOPIC_ARN"); } catch { return NextResponse.json({ error: "not_configured" }, { status: 500 }); }
  const raw = await req.text();
  if (raw.length > 100_000) return NextResponse.json({ error: "too_large" }, { status: 413 });
  const out = await handleSnsRequest(raw, { expectedTopicArn: topic, db: createServiceDb() });
  return NextResponse.json({ ok: out.ok }, { status: out.status });
}
