import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnvConfig } from "@next/env";
import { describe, expect, it } from "vitest";
import { parseEnv, planWorkerEnv } from "../../src/lib/local-env";

describe("parseEnv", () => {
  it("reads values, ignores comments and blanks, strips surrounding quotes and trailing comments", () => {
    expect(parseEnv('A=1\n# c\n\nB="two words"\r\nC=x # note\nD={"1":"k"}\n=bad\nnoequals')).toEqual({ A: "1", B: "two words", C: "x", D: '{"1":"k"}' });
  });
});

describe("parseEnv: values that are only a comment are empty (the bug Allen hit on 6 Dec)", () => {
  it("treats 'KEY=   # comment' as empty, like Next.js does", () => {
    expect(parseEnv("A=        # JSON: {\"1\":\"<hemlig>\"} (nyckel-id -> nyckel)\nB=x # c\nC=#only\nD=\"a # b\"\nE=a#b")).toEqual({ A: "", B: "x", C: "", D: "a # b", E: "a#b" });
  });
  it("lets a later line win, like dotenv", () => expect(parseEnv("A=\nA=real")).toEqual({ A: "real" }));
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

describe("planWorkerEnv against what Next.js really reads", () => {
  it("starting from a copy of .env.example (empty keys with comments), every key the worker needs ends up with a value", () => {
    const dir = mkdtempSync(join(tmpdir(), "envtest-"));
    const file = join(dir, ".env.local");
    writeFileSync(file, readFileSync(join(__dirname, "../../.env.example"), "utf8") + "SUPABASE_SERVICE_ROLE_KEY=dummy\n");
    const plan = planWorkerEnv(readFileSync(file, "utf8"));
    writeFileSync(file, readFileSync(file, "utf8") + plan.append);
    const keys = ["WORKER_SHARED_SECRET", "UNSUBSCRIBE_HMAC_KEYS", "APP_BASE_URL", "EMAIL_FROM_ADDRESS", "EMAIL_PROVIDER"];
    const before = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    const env = process.env as Record<string, string | undefined>;
    const mode = env.NODE_ENV;
    env.NODE_ENV = "development";            // Next skips .env.local when NODE_ENV is "test", which is what vitest sets
    try {
      loadEnvConfig(dir, true, undefined, true);
      for (const k of keys) expect(process.env[k], k).toBeTruthy();                      // what the app sees, by Next's own loader
      expect(Object.keys(JSON.parse(process.env.UNSUBSCRIBE_HMAC_KEYS!))).toEqual(["1"]);
      expect(process.env.WORKER_SHARED_SECRET!.length).toBeGreaterThanOrEqual(32);
      expect(planWorkerEnv(readFileSync(file, "utf8")).added).toEqual([]);                // and a second run has nothing left to add
    } finally { env.NODE_ENV = mode; for (const k of keys) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
  });
});
