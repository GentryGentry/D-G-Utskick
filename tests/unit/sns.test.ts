import { createSign, generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleSnsRequest } from "../../src/lib/sns-handler";
import { isTrustedCertUrl, isTrustedSnsUrl, parseSnsMessage, stringToSign, verifySnsMessage, type SnsMessage } from "../../src/lib/sns";
import { parseSesEvent } from "../../src/lib/ses-events";

const TOPIC = "arn:aws:sns:eu-north-1:123456789012:dg-utskick-ses-events";
const CERT_URL = "https://sns.eu-north-1.amazonaws.com/SimpleNotificationService-abc123.pem";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const fetchCert = async () => PEM;

function signed(over: Partial<SnsMessage> = {}, version: "1" | "2" = "2"): SnsMessage {
  const m: SnsMessage = {
    Type: "Notification", MessageId: "m-1", TopicArn: TOPIC, Message: "{}", Timestamp: "2026-12-12T10:00:00.000Z",
    SignatureVersion: version, Signature: "", SigningCertURL: CERT_URL, ...over,
  };
  const s = createSign(version === "1" ? "RSA-SHA1" : "RSA-SHA256"); s.update(stringToSign(m), "utf8");
  return { ...m, Signature: s.sign(privateKey, "base64") };
}

describe("verifySnsMessage", () => {
  it("accepts a correctly signed message from our topic (both signature versions)", async () => {
    await verifySnsMessage(signed(), { expectedTopicArn: TOPIC, fetchCert });
    await verifySnsMessage(signed({}, "1"), { expectedTopicArn: TOPIC, fetchCert });
    await verifySnsMessage(signed({ Subject: "s" }), { expectedTopicArn: TOPIC, fetchCert });
  });
  it("rejects a changed body, a bad signature, another topic and an unknown signature version", async () => {
    const m = signed();
    await expect(verifySnsMessage({ ...m, Message: '{"x":1}' }, { expectedTopicArn: TOPIC, fetchCert })).rejects.toThrow("sns_bad_signature");
    await expect(verifySnsMessage({ ...m, Signature: "AAAA" }, { expectedTopicArn: TOPIC, fetchCert })).rejects.toThrow();
    await expect(verifySnsMessage(m, { expectedTopicArn: "arn:aws:sns:eu-north-1:999:other", fetchCert })).rejects.toThrow("sns_wrong_topic");
    await expect(verifySnsMessage({ ...m, SignatureVersion: "3" }, { expectedTopicArn: TOPIC, fetchCert })).rejects.toThrow("sns_bad_signature_version");
    await expect(verifySnsMessage(m, { expectedTopicArn: "", fetchCert })).rejects.toThrow("sns_wrong_topic");
  });
  it("rejects a certificate address that is not Amazon SNS, before fetching anything", async () => {
    const spy = vi.fn(fetchCert);
    for (const url of ["http://sns.eu-north-1.amazonaws.com/SimpleNotificationService-a.pem", "https://evil.example.com/SimpleNotificationService-a.pem",
      "https://sns.eu-north-1.amazonaws.com.evil.com/SimpleNotificationService-a.pem", "https://sns.eu-north-1.amazonaws.com/other.pem",
      "https://sns.eu-north-1.amazonaws.com:8443/SimpleNotificationService-a.pem", "https://user@sns.eu-north-1.amazonaws.com/SimpleNotificationService-a.pem", "not a url"]) {
      await expect(verifySnsMessage(signed({ SigningCertURL: url }), { expectedTopicArn: TOPIC, fetchCert: spy })).rejects.toThrow("sns_untrusted_cert_url");
    }
    expect(spy).not.toHaveBeenCalled();
    expect(isTrustedCertUrl(CERT_URL)).toBe(true);
    expect(isTrustedSnsUrl("https://sns.eu-north-1.amazonaws.com/?Action=ConfirmSubscription&Token=x")).toBe(true);
    expect(isTrustedSnsUrl("https://169.254.169.254/latest")).toBe(false);
  });
  it("parseSnsMessage refuses garbage", () => {
    for (const bad of ["", "{", "[]", '{"Type":"Other"}', '{"Type":"Notification"}']) expect(() => parseSnsMessage(bad)).toThrow();
  });
});

describe("parseSesEvent", () => {
  const ev = (o: object) => JSON.stringify({ mail: { messageId: "0100abcdef", tags: { recipient_id: ["11111111-2222-4333-8444-555555555555"] } }, ...o });
  it("maps the four events we act on and drops addresses", () => {
    const hard = parseSesEvent(ev({ eventType: "Bounce", bounce: { bounceType: "Permanent", bounceSubType: "General", bouncedRecipients: [{ emailAddress: "a@example.com" }] } }))!;
    expect(hard.kind).toBe("bounce_hard");
    expect(hard.recipientTag).toBe("11111111-2222-4333-8444-555555555555");
    expect(JSON.stringify(hard.safe)).not.toContain("example.com");
    expect(parseSesEvent(ev({ eventType: "Bounce", bounce: { bounceType: "Transient" } }))!.kind).toBe("bounce_soft");
    expect(parseSesEvent(ev({ notificationType: "Bounce", bounce: { bounceType: "Undetermined" } }))!.kind).toBe("bounce_hard");
    expect(parseSesEvent(ev({ eventType: "Complaint", complaint: { complaintFeedbackType: "abuse", complainedRecipients: [{ emailAddress: "a@example.com" }] } }))!.kind).toBe("complaint");
    expect(parseSesEvent(ev({ eventType: "Delivery" }))!.kind).toBe("delivery");
    expect(parseSesEvent(ev({ eventType: "Reject" }))!.kind).toBe("reject");
  });
  it("ignores events we do not act on and bad ids", () => {
    expect(parseSesEvent(ev({ eventType: "Send" }))).toBeNull();
    expect(parseSesEvent(ev({ eventType: "DeliveryDelay" }))).toBeNull();
    expect(parseSesEvent(JSON.stringify({ eventType: "Delivery", mail: { messageId: "a\nb-long" } }))).toBeNull();
    expect(parseSesEvent(JSON.stringify({ eventType: "Delivery" }))).toBeNull();
    expect(() => parseSesEvent("not json")).toThrow();
  });
});

describe("handleSnsRequest", () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const db = (fail = false) => ({ async rpc(fn: string, args: Record<string, unknown> = {}) { calls.push({ fn, args }); if (fail) throw new Error("rpc"); return null as never; } });
  const msg = JSON.stringify({ eventType: "Bounce", mail: { messageId: "0100abcdef" }, bounce: { bounceType: "Permanent" } });
  const run = (m: SnsMessage | string, o: { fail?: boolean; confirm?: (u: string) => Promise<void> } = {}) =>
    handleSnsRequest(typeof m === "string" ? m : JSON.stringify(m), { expectedTopicArn: TOPIC, db: db(o.fail), fetchCert, confirm: o.confirm });

  it("applies a genuine bounce through the database function and nothing else", async () => {
    calls.length = 0;
    expect(await run(signed({ Message: msg }))).toEqual({ ok: true, status: 200 });
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe("apply_provider_event");
    expect(calls[0].args).toMatchObject({ p_kind: "bounce_hard", p_message_id: "0100abcdef" });
  });
  it("does nothing for forged, other-topic or malformed messages", async () => {
    calls.length = 0;
    expect((await run({ ...signed({ Message: msg }), Message: msg.replace("Permanent", "Transient") })).status).toBe(403);
    expect((await run(signed({ Message: msg, TopicArn: "arn:aws:sns:eu-north-1:1:x" }))).status).toBe(403);
    expect((await run("nonsense")).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it("asks SNS to retry (500) when the database fails, and acknowledges events it ignores", async () => {
    expect((await run(signed({ Message: msg }), { fail: true })).status).toBe(500);
    calls.length = 0;
    expect((await run(signed({ Message: JSON.stringify({ eventType: "Send", mail: { messageId: "0100abcdef" } }) }))).status).toBe(200);
    expect(calls).toHaveLength(0);
  });
  it("confirms a subscription only for a signed message with an Amazon SNS address", async () => {
    const confirm = vi.fn(async () => {});
    const sub = (over: Partial<SnsMessage>) => signed({ Type: "SubscriptionConfirmation", Token: "t", SubscribeURL: "https://sns.eu-north-1.amazonaws.com/?Action=ConfirmSubscription&Token=t", ...over });
    expect((await run(sub({}), { confirm })).status).toBe(200);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((await run(sub({ SubscribeURL: "https://evil.example.com/confirm" }), { confirm })).status).toBe(400);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
