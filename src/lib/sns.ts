import { createVerify } from "node:crypto";

// Verifies that a message really comes from Amazon SNS (ARCHITECTURE section 5, "Falsk SNS-händelse").
// Rules, in the order they are checked:
//   1. The message must be one of the three known types and have every field its type needs.
//   2. SigningCertURL must be https, on sns.<region>.amazonaws.com, with a /SimpleNotificationService-*.pem path.
//      Without this anyone could point us at their own certificate and sign anything.
//   3. The signature must match the canonical string AWS defines for that message type.
//   4. TopicArn must be OUR topic (checked by the caller with `expectedTopicArn`).
// Nothing here logs the message body.

export type SnsMessage = {
  Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation";
  MessageId: string; TopicArn: string; Message: string; Timestamp: string;
  SignatureVersion: string; Signature: string; SigningCertURL: string;
  Subject?: string; Token?: string; SubscribeURL?: string; UnsubscribeURL?: string;
};

const CERT_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com$/;
const CERT_PATH = /^\/SimpleNotificationService-[a-zA-Z0-9]+\.pem$/;

export function isTrustedSnsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.port && !u.username && !u.password && CERT_HOST.test(u.hostname);
  } catch { return false; }
}

export function isTrustedCertUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return isTrustedSnsUrl(raw) && CERT_PATH.test(u.pathname);
  } catch { return false; }
}

const FIELDS: Record<SnsMessage["Type"], string[]> = {
  Notification: ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"],   // Subject is only signed when present
  SubscriptionConfirmation: ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"],
  UnsubscribeConfirmation: ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"],
};

/** The exact text AWS signed: name, newline, value, newline for each field, in alphabetical order. */
export function stringToSign(m: SnsMessage): string {
  const rec = m as unknown as Record<string, string | undefined>;
  let out = "";
  for (const k of FIELDS[m.Type]) {
    const v = rec[k];
    if (k === "Subject" && v === undefined) continue;
    if (v === undefined) throw new Error("sns_missing_field");
    out += `${k}\n${v}\n`;
  }
  return out;
}

export function parseSnsMessage(raw: string): SnsMessage {
  let m: unknown;
  try { m = JSON.parse(raw); } catch { throw new Error("sns_bad_json"); }
  if (!m || typeof m !== "object") throw new Error("sns_bad_shape");
  const o = m as Record<string, unknown>;
  if (o.Type !== "Notification" && o.Type !== "SubscriptionConfirmation" && o.Type !== "UnsubscribeConfirmation") throw new Error("sns_bad_type");
  for (const k of ["MessageId", "TopicArn", "Message", "Timestamp", "SignatureVersion", "Signature", "SigningCertURL"]) {
    if (typeof o[k] !== "string") throw new Error("sns_missing_field");
  }
  return o as unknown as SnsMessage;
}

export type CertFetcher = (url: string) => Promise<string>;

const certCache = new Map<string, string>();
export const fetchCertFromAws: CertFetcher = async (url) => {
  const hit = certCache.get(url);
  if (hit) return hit;
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error("sns_cert_fetch_failed");
  const pem = await res.text();
  if (pem.length > 20_000 || !pem.includes("BEGIN CERTIFICATE")) throw new Error("sns_bad_cert");
  certCache.set(url, pem);
  return pem;
};

/** Throws unless the message is a genuine SNS message for the expected topic. */
export async function verifySnsMessage(m: SnsMessage, opts: { expectedTopicArn: string; fetchCert?: CertFetcher }): Promise<void> {
  if (!opts.expectedTopicArn || m.TopicArn !== opts.expectedTopicArn) throw new Error("sns_wrong_topic");
  if (!isTrustedCertUrl(m.SigningCertURL)) throw new Error("sns_untrusted_cert_url");
  const algo = m.SignatureVersion === "1" ? "RSA-SHA1" : m.SignatureVersion === "2" ? "RSA-SHA256" : null;
  if (!algo) throw new Error("sns_bad_signature_version");
  const cert = await (opts.fetchCert ?? fetchCertFromAws)(m.SigningCertURL);
  const v = createVerify(algo);
  v.update(stringToSign(m), "utf8");
  if (!v.verify(cert, m.Signature, "base64")) throw new Error("sns_bad_signature");
}
