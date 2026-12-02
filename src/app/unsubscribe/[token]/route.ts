import { NextResponse, type NextRequest } from "next/server";
import { createServiceDb } from "../../../lib/supabase/service";
import { parseKeys, verifyToken } from "../../../lib/unsubscribe-token";

// Public, no login. GET only SHOWS a page (link scanners open links; they must not unsubscribe anyone).
// POST does it, also for one-click unsubscribe (RFC 8058: the mail program POSTs "List-Unsubscribe=One-Click").
// The answer is the same for a valid and an invalid link, and says nothing about whether an address existed.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};
const page = (inner: string, status = 200) => new NextResponse(
  `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Utskick</title>
<style>body{font:16px/1.55 Arial,sans-serif;max-width:30rem;margin:3rem auto;padding:0 1rem;color:#1a1a1a}button{font:inherit;padding:.6rem 1.1rem;cursor:pointer}</style></head><body>${inner}</body></html>`,
  { status, headers: HEADERS });

export async function GET() {
  return page(`<h1>Avregistrera dig från utskick</h1><p>Vill du sluta få utskick? Tryck på knappen.</p>
<form method="post"><button type="submit">Avregistrera mig</button></form>`);
}

export async function POST(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  try {
    const id = verifyToken(parseKeys(process.env.UNSUBSCRIBE_HMAC_KEYS), token);
    if (id) await createServiceDb().rpc("unsubscribe_by_recipient", { p_recipient: id });
  } catch {
    console.error("[unsubscribe] failed");   // no token, no address in the log
    return page("<h1>Något gick fel</h1><p>Försök igen om en stund.</p>", 500);
  }
  return page("<h1>Klart</h1><p>Om länken var giltig får du inga fler utskick.</p>");
}
