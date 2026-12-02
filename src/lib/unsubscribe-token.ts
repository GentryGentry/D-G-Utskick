import { createHmac, timingSafeEqual } from "node:crypto";

// Personal unsubscribe links (D-007, D-008). The link carries the recipient row id and a signature, so it can
// be checked without a database. It does not carry an e-mail address. Keys have ids so a key can be replaced
// without breaking links in mails that were already sent: new links use the highest id, old ids still verify.

export type TokenKeys = Record<string, string>;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KID_RE = /^[0-9]{1,6}$/;

export function parseKeys(json: string | undefined): TokenKeys {
  if (!json) throw new Error("UNSUBSCRIBE_HMAC_KEYS is missing (see .env.example)");
  let o: unknown;
  try { o = JSON.parse(json); } catch { throw new Error("UNSUBSCRIBE_HMAC_KEYS must be JSON like {\"1\":\"<secret>\"}"); }
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("UNSUBSCRIBE_HMAC_KEYS must be a JSON object");
  const keys: TokenKeys = {};
  for (const [k, v] of Object.entries(o)) {
    if (!KID_RE.test(k)) throw new Error("UNSUBSCRIBE_HMAC_KEYS: key ids must be numbers");
    if (typeof v !== "string" || v.length < 32) throw new Error("UNSUBSCRIBE_HMAC_KEYS: every key must be at least 32 characters");
    keys[k] = v;
  }
  if (Object.keys(keys).length === 0) throw new Error("UNSUBSCRIBE_HMAC_KEYS is empty");
  return keys;
}

const sign = (key: string, recipientId: string) => createHmac("sha256", key).update(`unsubscribe:v1:${recipientId}`).digest("base64url");

export function createToken(keys: TokenKeys, recipientId: string): string {
  if (!UUID_RE.test(recipientId)) throw new Error("bad recipient id");
  const kid = Object.keys(keys).sort((a, b) => Number(b) - Number(a))[0];
  if (!kid) throw new Error("no key");
  return `${kid}.${recipientId}.${sign(keys[kid], recipientId)}`;
}

/** Returns the recipient id, or null for anything that is not a valid token. Never throws. */
export function verifyToken(keys: TokenKeys, token: unknown): string | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [kid, id, sig] = parts;
  if (!KID_RE.test(kid) || !Object.prototype.hasOwnProperty.call(keys, kid) || !UUID_RE.test(id)) return null;
  const want = Buffer.from(sign(keys[kid], id));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return id;
}
