import { describe, expect, it } from "vitest";
import { parseEnv, planWorkerEnv } from "../../src/lib/local-env";

describe("parseEnv", () => {
  it("reads values, ignores comments and blanks, strips surrounding quotes and trailing comments", () => {
    expect(parseEnv('A=1\n# c\n\nB="two words"\r\nC=x # note\nD={"1":"k"}\n=bad\nnoequals')).toEqual({ A: "1", B: "two words", C: "x", D: '{"1":"k"}' });
  });
});

describe("planWorkerEnv", () => {
  let n = 0;
  const make = () => `generated-${++n}`;
  it("adds everything on an empty file, with a working JSON key list, and reports the Supabase keys as missing without inventing them", () => {
    n = 0;
    const p = planWorkerEnv("", make);
    expect(p.added).toEqual(["WORKER_SHARED_SECRET", "UNSUBSCRIBE_HMAC_KEYS", "APP_BASE_URL", "EMAIL_FROM_ADDRESS", "EMAIL_PROVIDER"]);
    const written = parseEnv(p.append);
    expect(JSON.parse(written.UNSUBSCRIBE_HMAC_KEYS)).toEqual({ "1": "generated-2" });
    expect(written.APP_BASE_URL).toBe("http://localhost:3000");
    expect(written.EMAIL_PROVIDER).toBe("console");
    expect(p.missing).toEqual(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"]);
  });
  it("never replaces a value that is already there, and starts on a new line when the file lacks a final newline", () => {
    const existing = "NEXT_PUBLIC_SUPABASE_URL=https://x.supabase.co\nNEXT_PUBLIC_SUPABASE_ANON_KEY=a\nSUPABASE_SERVICE_ROLE_KEY=s\nWORKER_SHARED_SECRET=mine\nEMAIL_PROVIDER=console";
    const p = planWorkerEnv(existing, make);
    expect(p.added).not.toContain("WORKER_SHARED_SECRET");
    expect(p.added).not.toContain("EMAIL_PROVIDER");
    expect(p.append.startsWith("\n")).toBe(true);
    expect(p.missing).toEqual([]);
    expect(parseEnv(existing + p.append).WORKER_SHARED_SECRET).toBe("mine");
  });
  it("adds nothing when everything is there", () => {
    const all = "NEXT_PUBLIC_SUPABASE_URL=u\nNEXT_PUBLIC_SUPABASE_ANON_KEY=a\nSUPABASE_SERVICE_ROLE_KEY=s\nWORKER_SHARED_SECRET=w\nUNSUBSCRIBE_HMAC_KEYS={}\nAPP_BASE_URL=x\nEMAIL_FROM_ADDRESS=y\nEMAIL_PROVIDER=console\n";
    expect(planWorkerEnv(all, make)).toEqual({ append: "", added: [], missing: [] });
  });
  it("makes secrets of at least 32 characters by default", () => {
    const w = parseEnv(planWorkerEnv("").append);
    expect(w.WORKER_SHARED_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(Object.values(JSON.parse(w.UNSUBSCRIBE_HMAC_KEYS))[0]).toHaveLength(64);
  });
});
