import { describe, expect, it } from "vitest";
import {
  aggregateObservations,
  createJobObservations,
  normalizeDimensionKey,
  normalizeSalaryToUsd,
  percentile,
  resolveBenchmark,
  type BenchmarkSnapshot,
  type HimalayasJob,
} from "../../src/market";

const nowSeconds = 1_798_000_000;
const fxRates = {
  USD: { rate: 1, date: "2026-12-30" },
  IDR: { rate: 16_000, date: "2026-12-29" },
};

function job(overrides: Partial<HimalayasJob> = {}): HimalayasJob {
  return {
    employmentType: "Full Time",
    minSalary: 10_000_000,
    maxSalary: 20_000_000,
    salaryPeriod: "monthly",
    currency: "IDR",
    expiryDate: nowSeconds + 86_400,
    locationRestrictions: ["Indonesia"],
    categories: ["Software-Engineer"],
    parentCategories: ["Developer"],
    ...overrides,
  };
}

describe("market benchmark pipeline primitives", () => {
  it("normalizes a salary range to annual USD using its source currency rate", () => {
    expect(normalizeSalaryToUsd(job(), fxRates, nowSeconds)).toEqual({
      status: "included",
      annualUsd: 11_250,
      fxDate: "2026-12-29",
    });

    expect(
      normalizeSalaryToUsd(
        job({
          minSalary: 50,
          maxSalary: 70,
          salaryPeriod: "hourly",
          currency: "USD",
        }),
        fxRates,
        nowSeconds,
      ),
    ).toEqual({
      status: "included",
      annualUsd: 124_800,
      fxDate: "2026-12-30",
    });
  });

  it("excludes non-Full-Time, unsalaried, expired, and unsupported-currency jobs", () => {
    expect(
      normalizeSalaryToUsd(job({ employmentType: "Contractor" }), fxRates, nowSeconds),
    ).toEqual({ status: "skipped", reason: "EMPLOYMENT_TYPE" });
    expect(
      normalizeSalaryToUsd(job({ minSalary: null, maxSalary: null }), fxRates, nowSeconds),
    ).toEqual({ status: "skipped", reason: "MISSING_SALARY" });
    expect(
      normalizeSalaryToUsd(job({ expiryDate: nowSeconds }), fxRates, nowSeconds),
    ).toEqual({ status: "skipped", reason: "EXPIRED" });
    expect(
      normalizeSalaryToUsd(job({ currency: "XXX" }), fxRates, nowSeconds),
    ).toEqual({ status: "skipped", reason: "UNSUPPORTED_CURRENCY" });
  });

  it("uses linearly interpolated percentiles", () => {
    expect(percentile([40, 10, 30, 20], 0.25)).toBe(17.5);
    expect(percentile([40, 10, 30, 20], 0.5)).toBe(25);
    expect(percentile([40, 10, 30, 20], 0.75)).toBe(32.5);
  });

  it("matches API slugs without collapsing distinct punctuation-based skills", () => {
    expect(normalizeDimensionKey("Software-Engineer")).toBe(
      normalizeDimensionKey("Software Engineer"),
    );
    expect(normalizeDimensionKey("C++")).not.toBe(normalizeDimensionKey("C#"));
  });

  it("aggregates category and role-family observations without retaining job fields", () => {
    const observations = Array.from({ length: 12 }, (_, index) =>
      createJobObservations(
        job({
          minSalary: 1_000 + index,
          maxSalary: 1_000 + index,
          salaryPeriod: "annual",
          currency: "USD",
        }),
        fxRates,
        nowSeconds,
      ),
    ).flatMap((result) => result.observations);

    const snapshot = aggregateObservations(observations, {
      snapshotDate: "2026-12-30",
      source: "Himalayas Remote Jobs API",
      sourceUrl: "https://himalayas.app",
      fxSource: "Frankfurter",
      fxSourceUrl: "https://frankfurter.dev/",
    });

    expect(snapshot.aggregates).toHaveLength(4);
    expect(snapshot.aggregates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          geoBucket: "LOCAL_ID",
          dimension: "skill",
          key: "Software-Engineer",
          n: 12,
          p50: 1_005.5,
          fxDate: "2026-12-30",
        }),
        expect.objectContaining({
          geoBucket: "GLOBAL_APAC",
          dimension: "skill",
          key: "Software-Engineer",
          n: 12,
        }),
        expect.objectContaining({
          geoBucket: "LOCAL_ID",
          dimension: "role_family",
          key: "Developer",
          n: 12,
        }),
        expect.objectContaining({
          geoBucket: "GLOBAL_APAC",
          dimension: "role_family",
          key: "Developer",
          n: 12,
        }),
      ]),
    );
    expect(JSON.stringify(snapshot)).not.toContain("companyName");
  });

  it("uses same-geo role-family fallback and never leaks global data into local", () => {
    const snapshot: BenchmarkSnapshot = {
      version: 1,
      snapshotDate: "2026-12-30",
      source: "Himalayas Remote Jobs API",
      sourceUrl: "https://himalayas.app",
      fxSource: "Frankfurter",
      fxSourceUrl: "https://frankfurter.dev/",
      aggregates: [
        {
          geoBucket: "LOCAL_ID",
          dimension: "skill",
          key: "Software-Engineer",
          p25: 80,
          p50: 100,
          p75: 120,
          n: 5,
          fxDate: "2026-12-30",
        },
        {
          geoBucket: "LOCAL_ID",
          dimension: "role_family",
          key: "Developer",
          p25: 70,
          p50: 90,
          p75: 110,
          n: 10,
          fxDate: "2026-12-30",
        },
        {
          geoBucket: "GLOBAL_APAC",
          dimension: "role_family",
          key: "Developer",
          p25: 150,
          p50: 200,
          p75: 250,
          n: 30,
          fxDate: "2026-12-30",
        },
      ],
    };

    expect(
      resolveBenchmark(snapshot, {
        skill: "Software Engineer",
        roleFamily: "Developer",
        geoBucket: "LOCAL_ID",
      }),
    ).toMatchObject({ tier: 2, n: 10, p50: 90 });

    const noLocalFallback = resolveBenchmark(
      {
        ...snapshot,
        aggregates: snapshot.aggregates.map((aggregate) =>
          aggregate.geoBucket === "LOCAL_ID" &&
          aggregate.dimension === "role_family"
            ? { ...aggregate, n: 9 }
            : aggregate,
        ),
      },
      {
        skill: "Software Engineer",
        roleFamily: "Developer",
        geoBucket: "LOCAL_ID",
      },
    );
    expect(noLocalFallback).toMatchObject({
      tier: 3,
      n: 9,
      p25: null,
      p50: null,
      p75: null,
    });
  });
});
