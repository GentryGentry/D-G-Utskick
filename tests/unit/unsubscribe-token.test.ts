import { describe, expect, it } from "vitest";
import { createToken, parseKeys, verifyToken } from "../../src/lib/unsubscribe-token";

const ID = "11111111-2222-4333-8444-555555555555";
const K1 = { "1": "a".repeat(40) };
const K12 = { "1": "a".repeat(40), "2": "b".repeat(40) };

describe("unsubscribe token", () => {
  it("round-trips the recipient id", () => expect(verifyToken(K1, createToken(K1, ID))).toBe(ID));
  it("contains no e-mail address and nothing but key id, recipient id and signature", () => {
    const t = createToken(K1, ID);
    expect(t.split(".")).toHaveLength(3);
    expect(t).not.toMatch(/@/);
  });
  it("rejects a changed id, a changed signature, another key and every kind of garbage", () => {
    const t = createToken(K1, ID);
    const [k, , s] = t.split(".");
    expect(verifyToken(K1, `${k}.11111111-2222-4333-8444-555555555556.${s}`)).toBeNull();
    expect(verifyToken(K1, t.slice(0, -2) + (t.endsWith("AA") ? "BB" : "AA"))).toBeNull();
    expect(verifyToken({ "1": "c".repeat(40) }, t)).toBeNull();
    for (const bad of ["", "x", "1.2.3", "1..", `1.${ID}.`, `9.${ID}.${s}`, `__proto__.${ID}.${s}`, "a".repeat(500), null, undefined, 5, {}])
      expect(verifyToken(K1, bad as never)).toBeNull();
  });
  it("new links use the highest key id, and links made with an older key still work", () => {
    expect(createToken(K12, ID).startsWith("2.")).toBe(true);
    expect(verifyToken(K12, createToken(K1, ID))).toBe(ID);
    expect(verifyToken(K1, createToken(K12, ID))).toBeNull();   // after a key was removed, its links stop working
  });
  it("refuses an id that is not a UUID", () => expect(() => createToken(K1, "not-a-uuid")).toThrow());
});

describe("parseKeys", () => {
  it("accepts {id: secret}", () => expect(parseKeys('{"1":"' + "x".repeat(32) + '"}')).toEqual({ "1": "x".repeat(32) }));
  it("refuses missing, broken, empty, short and oddly named keys", () => {
    for (const bad of [undefined, "", "{", "[]", "{}", '{"1":"short"}', '{"a":"' + "x".repeat(32) + '"}', '{"1":5}'])
      expect(() => parseKeys(bad as never), String(bad)).toThrow();
  });
});
