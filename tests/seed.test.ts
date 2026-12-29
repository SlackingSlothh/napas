import { describe, expect, it } from "vitest";
import { mondayWib, SEED_PROJECTS } from "../src/db/seed";

describe("seed Raka", () => {
  it("menyisakan slot 0,0,10,24,24", () => {
    const free = [1, 2, 3, 4, 5].map(
      (week) => 24 - SEED_PROJECTS.reduce((sum, p) => sum + (week <= p.weeks ? p.hoursPerWeek : 0), 0),
    );
    expect(free).toEqual([0, 0, 10, 24, 24]);
  });

  it("jam WBS sama dengan alokasi", () => {
    for (const p of SEED_PROJECTS) {
      expect(p.tasks.reduce((s, [, h]) => s + h, 0)).toBe(p.hoursPerWeek * p.weeks);
    }
  });

  it("anchor berganti Senin 00.00 WIB", () => {
    expect(mondayWib(new Date("2027-01-03T16:59:00Z"))).toBe("2026-12-28");
    expect(mondayWib(new Date("2027-01-03T17:00:00Z"))).toBe("2027-01-04");
  });
});
