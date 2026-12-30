export type GeoBucket = "LOCAL_ID" | "GLOBAL_APAC";
export type BenchmarkDimension = "skill" | "role_family";

export type HimalayasJob = {
  employmentType: string;
  minSalary: number | null;
  maxSalary: number | null;
  salaryPeriod: string;
  currency: string | null;
  expiryDate: number | null;
  locationRestrictions: string[];
  categories: string[];
  parentCategories: string[];
};

export type CurrencyRate = {
  rate: number;
  date: string;
};

export type NormalizedSalary =
  | { status: "included"; annualUsd: number; fxDate: string }
  | {
      status: "skipped";
      reason:
        | "EMPLOYMENT_TYPE"
        | "MISSING_SALARY"
        | "EXPIRED"
        | "INVALID_SALARY"
        | "UNKNOWN_PERIOD"
        | "UNSUPPORTED_CURRENCY";
    };

export type MarketObservation = {
  geoBucket: GeoBucket;
  dimension: BenchmarkDimension;
  key: string;
  annualUsd: number;
  fxDate: string;
};

export type BenchmarkAggregate = {
  geoBucket: GeoBucket;
  dimension: BenchmarkDimension;
  key: string;
  p25: number;
  p50: number;
  p75: number;
  n: number;
  fxDate: string;
};

export type BenchmarkSnapshot = {
  version: 1;
  snapshotDate: string;
  source: string;
  sourceUrl: string;
  fxSource: string;
  fxSourceUrl: string;
  aggregates: BenchmarkAggregate[];
};

export type BenchmarkRequest = {
  skill: string;
  roleFamily: string;
  geoBucket: GeoBucket;
};

export type BenchmarkResult = {
  p25: number | null;
  p50: number | null;
  p75: number | null;
  n: number;
  tier: 1 | 2 | 3;
  snapshotDate: string;
  fxDate: string | null;
  source: string;
  sourceUrl: string;
  fxSource: string;
  fxSourceUrl: string;
};

export const BENCHMARK_SOURCE = {
  source: "Himalayas Remote Jobs API",
  sourceUrl: "https://himalayas.app/docs/remote-jobs-api",
  fxSource: "Frankfurter",
  fxSourceUrl: "https://frankfurter.dev/",
} as const;

export const INCLUDED_EMPLOYMENT_TYPES: ReadonlySet<string> = new Set([
  "Full Time",
]);

const APAC_COUNTRIES = new Set([
  "afghanistan",
  "armenia",
  "azerbaijan",
  "bahrain",
  "american samoa",
  "australia",
  "bangladesh",
  "bhutan",
  "brunei",
  "brunei darussalam",
  "cambodia",
  "china",
  "christmas island",
  "cocos islands",
  "cocos (keeling) islands",
  "cook islands",
  "cyprus",
  "georgia",
  "fiji",
  "french polynesia",
  "guam",
  "hong kong",
  "india",
  "iran",
  "iraq",
  "indonesia",
  "israel",
  "japan",
  "jordan",
  "kazakhstan",
  "kiribati",
  "laos",
  "lao people's democratic republic",
  "macau",
  "macao",
  "lebanon",
  "malaysia",
  "maldives",
  "marshall islands",
  "micronesia",
  "micronesia, federated states of",
  "mongolia",
  "myanmar",
  "nauru",
  "nepal",
  "new caledonia",
  "new zealand",
  "niue",
  "norfolk island",
  "northern mariana islands",
  "north korea",
  "korea, democratic people's republic of",
  "oman",
  "pakistan",
  "palau",
  "papua new guinea",
  "philippines",
  "pitcairn",
  "palestine",
  "state of palestine",
  "qatar",
  "saudi arabia",
  "samoa",
  "singapore",
  "solomon islands",
  "south korea",
  "korea, republic of",
  "sri lanka",
  "syria",
  "taiwan",
  "tajikistan",
  "thailand",
  "timor-leste",
  "tokelau",
  "tonga",
  "turkey",
  "türkiye",
  "turkmenistan",
  "tuvalu",
  "united arab emirates",
  "uzbekistan",
  "vanuatu",
  "vietnam",
  "wallis and futuna",
  "yemen",
]);

const HOURS_PER_YEAR: Record<string, number> = {
  hourly: 2_080,
  weekly: 52,
  fortnightly: 26,
  monthly: 12,
  annual: 1,
};

export function normalizeSalaryToUsd(
  job: HimalayasJob,
  rates: Readonly<Record<string, CurrencyRate>>,
  nowSeconds: number,
): NormalizedSalary {
  if (!INCLUDED_EMPLOYMENT_TYPES.has(job.employmentType)) {
    return { status: "skipped", reason: "EMPLOYMENT_TYPE" };
  }
  if (job.expiryDate === null || job.expiryDate <= nowSeconds) {
    return { status: "skipped", reason: "EXPIRED" };
  }

  const min = job.minSalary;
  const max = job.maxSalary;
  if (min === null && max === null) {
    return { status: "skipped", reason: "MISSING_SALARY" };
  }
  if (
    (min !== null && (!Number.isFinite(min) || min < 0)) ||
    (max !== null && (!Number.isFinite(max) || max < 0)) ||
    (min !== null && max !== null && max < min)
  ) {
    return { status: "skipped", reason: "INVALID_SALARY" };
  }

  const hoursPerYear = HOURS_PER_YEAR[job.salaryPeriod.toLowerCase()];
  if (hoursPerYear === undefined) {
    return { status: "skipped", reason: "UNKNOWN_PERIOD" };
  }
  if (!job.currency) {
    return { status: "skipped", reason: "UNSUPPORTED_CURRENCY" };
  }

  const rate = rates[job.currency.toUpperCase()];
  if (!rate || !Number.isFinite(rate.rate) || rate.rate <= 0) {
    return { status: "skipped", reason: "UNSUPPORTED_CURRENCY" };
  }

  const lowerBound = min ?? max;
  const upperBound = max ?? min;
  if (lowerBound === null || upperBound === null) {
    return { status: "skipped", reason: "MISSING_SALARY" };
  }

  const midpoint = (lowerBound + upperBound) / 2;
  return {
    status: "included",
    annualUsd: (midpoint * hoursPerYear) / rate.rate,
    fxDate: rate.date,
  };
}

export function getGeoBuckets(
  locationRestrictions: readonly string[],
): GeoBucket[] {
  if (locationRestrictions.length === 0) {
    return ["GLOBAL_APAC"];
  }

  const normalized = locationRestrictions.map((location) =>
    location.trim().toLowerCase(),
  );
  const buckets: GeoBucket[] = [];
  if (normalized.includes("indonesia")) {
    buckets.push("LOCAL_ID");
  }
  if (normalized.some((location) => APAC_COUNTRIES.has(location))) {
    buckets.push("GLOBAL_APAC");
  }
  return buckets;
}

export function createJobObservations(
  job: HimalayasJob,
  rates: Readonly<Record<string, CurrencyRate>>,
  nowSeconds: number,
): { normalization: NormalizedSalary; observations: MarketObservation[] } {
  const normalization = normalizeSalaryToUsd(job, rates, nowSeconds);
  if (normalization.status === "skipped") {
    return { normalization, observations: [] };
  }

  const geoBuckets = getGeoBuckets(job.locationRestrictions);
  const dimensions: Array<{
    dimension: BenchmarkDimension;
    keys: string[];
  }> = [
    { dimension: "skill", keys: job.categories },
    { dimension: "role_family", keys: job.parentCategories },
  ];

  return {
    normalization,
    observations: geoBuckets.flatMap((geoBucket) =>
      dimensions.flatMap(({ dimension, keys }) =>
        [...new Set(keys.map((key) => key.trim()).filter(Boolean))].map(
          (key) => ({
            geoBucket,
            dimension,
            key,
            annualUsd: normalization.annualUsd,
            fxDate: normalization.fxDate,
          }),
        ),
      ),
    ),
  };
}

export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) {
    throw new Error("Cannot calculate a percentile for an empty set.");
  }
  if (fraction < 0 || fraction > 1 || !Number.isFinite(fraction)) {
    throw new RangeError("Percentile fraction must be between 0 and 1.");
  }

  const sorted = [...values].sort((left, right) => left - right);
  const position = (sorted.length - 1) * fraction;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const weight = position - lowerIndex;
  return sorted[lowerIndex] * (1 - weight) + sorted[upperIndex] * weight;
}

export function aggregateObservations(
  observations: readonly MarketObservation[],
  metadata: Pick<BenchmarkSnapshot, "snapshotDate"> &
    Omit<BenchmarkSnapshot, "version" | "snapshotDate" | "aggregates">,
): BenchmarkSnapshot {
  const groups = new Map<
    string,
    { geoBucket: GeoBucket; dimension: BenchmarkDimension; key: string; values: number[]; fxDates: string[] }
  >();

  for (const observation of observations) {
    const groupKey = JSON.stringify([
      observation.geoBucket,
      observation.dimension,
      observation.key,
    ]);
    const group = groups.get(groupKey) ?? {
      geoBucket: observation.geoBucket,
      dimension: observation.dimension,
      key: observation.key,
      values: [],
      fxDates: [],
    };
    group.values.push(observation.annualUsd);
    group.fxDates.push(observation.fxDate);
    groups.set(groupKey, group);
  }

  return {
    version: 1,
    ...metadata,
    aggregates: [...groups.values()].map((group) => ({
      geoBucket: group.geoBucket,
      dimension: group.dimension,
      key: group.key,
      p25: percentile(group.values, 0.25),
      p50: percentile(group.values, 0.5),
      p75: percentile(group.values, 0.75),
      n: group.values.length,
      fxDate: group.fxDates.sort()[0],
    })),
  };
}

export function normalizeDimensionKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function resolveBenchmark(
  snapshot: BenchmarkSnapshot,
  request: BenchmarkRequest,
): BenchmarkResult {
  const find = (dimension: BenchmarkDimension, key: string) =>
    snapshot.aggregates.find(
      (aggregate) =>
        aggregate.geoBucket === request.geoBucket &&
        aggregate.dimension === dimension &&
        normalizeDimensionKey(aggregate.key) === normalizeDimensionKey(key),
    );

  const skill = find("skill", request.skill);
  const roleFamily = find("role_family", request.roleFamily);
  const selected =
    skill && skill.n >= 10
      ? { aggregate: skill, tier: 1 as const }
      : roleFamily && roleFamily.n >= 10
        ? { aggregate: roleFamily, tier: 2 as const }
        : {
            aggregate: roleFamily ?? skill,
            tier: 3 as const,
          };
  const aggregate = selected.aggregate;
  const withNumbers = selected.tier !== 3 && aggregate !== undefined;

  return {
    p25: withNumbers ? aggregate.p25 : null,
    p50: withNumbers ? aggregate.p50 : null,
    p75: withNumbers ? aggregate.p75 : null,
    n: aggregate?.n ?? 0,
    tier: selected.tier,
    snapshotDate: snapshot.snapshotDate,
    fxDate: aggregate?.fxDate ?? null,
    source: snapshot.source,
    sourceUrl: snapshot.sourceUrl,
    fxSource: snapshot.fxSource,
    fxSourceUrl: snapshot.fxSourceUrl,
  };
}
