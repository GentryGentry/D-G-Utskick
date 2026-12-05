import { describe, expect, it } from "vitest";
import { brief, confirmMatches, summarize } from "../../src/lib/campaign-stats";

describe("summarize: every recipient is in exactly one line and the lines add up to Y", () => {
  it("adds up when the rows equal Y, and shows only lines with something in them, in a fixed order", () => {
    const s = summarize([{ status: "skipped", n: 1 }, { status: "sent", n: 110 }, { status: "bounced", n: 2 }, { status: "queued", n: 1 }], 114);
    expect(s.lines.map((l) => [l.key, l.n])).toEqual([["queued", 1], ["sent", 110], ["bounced", 2], ["skipped", 1]]);
    expect(s).toMatchObject({ total: 114, expected: 114, adds_up: true });
  });
  it("says it does NOT add up when a row is missing or extra (Egrannar's 164 + 5 of 176 must never be repeated)", () => {
    expect(summarize([{ status: "sent", n: 164 }, { status: "bounced", n: 5 }], 176)).toMatchObject({ total: 169, adds_up: false });
    expect(summarize([{ status: "sent", n: 5 }], 3).adds_up).toBe(false);
  });
  it("counts an unknown status as 'other' instead of dropping it, so the sum stays honest", () => {
    const s = summarize([{ status: "sent", n: 2 }, { status: "something_new", n: 1 }], 3);
    expect(s.lines.at(-1)).toMatchObject({ key: "other", n: 1 });
    expect(s.adds_up).toBe(true);
  });
  it("handles nothing at all, and ignores nonsense numbers", () => {
    expect(summarize([], 0)).toMatchObject({ total: 0, adds_up: true, lines: [] });
    expect(summarize([{ status: "sent", n: -4 }, { status: "sent", n: Number.NaN }], 0).total).toBe(0);
  });
  it("has a line for every status the database can produce", () => {
    const all = ["queued", "sending", "sent", "delivered", "unknown", "bounced", "complained", "rejected", "failed", "skipped", "cancelled"];
    const s = summarize(all.map((status) => ({ status, n: 1 })), all.length);
    expect(s.lines.map((l) => l.key)).toEqual(all);
    expect(s.adds_up).toBe(true);
  });
});

describe("brief", () => {
  it("groups for the list", () => {
    expect(brief([{ status: "sent", n: 3 }, { status: "delivered", n: 2 }, { status: "queued", n: 4 }, { status: "sending", n: 1 },
      { status: "unknown", n: 1 }, { status: "bounced", n: 2 }, { status: "skipped", n: 5 }, { status: "cancelled", n: 6 }]))
      .toEqual({ sent: 5, waiting: 5, problems: 3, notSent: 11 });
    expect(brief([])).toEqual({ sent: 0, waiting: 0, problems: 0, notSent: 0 });
  });
});

describe("confirmMatches: the sender must type the exact number they were shown", () => {
  it("accepts the number, with spaces around it", () => { expect(confirmMatches("114", 114)).toBe(true); expect(confirmMatches("  114 ", 114)).toBe(true); });
  it("refuses everything else", () => {
    for (const bad of ["", "113", "115", "0114", "114 st", "114.0", "tre", "1 14", "-114", null, undefined, 114, {}, ["114"]]) expect(confirmMatches(bad, 114), String(bad)).toBe(false);
    expect(confirmMatches("0", 0)).toBe(false);        // nothing to confirm when there are no recipients
    expect(confirmMatches("3", 3.5)).toBe(false);
  });
});
