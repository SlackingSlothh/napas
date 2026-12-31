import { setTimeout as sleep } from "node:timers/promises";
import {
  aggregateObservations,
  BENCHMARK_SOURCE,
  createJobObservations,
  type CurrencyRate,
  type HimalayasJob,
  type MarketObservation,
} from "./index";
import { writeDuckDbSnapshot } from "./storage";

const HIMALAYAS_API_URL = "https://himalayas.app/jobs/api";
const FRANKFURTER_API_URL = "https://api.frankfurter.dev/v2/rates?base=USD";
const PAGE_LIMIT = 20;
const REQUEST_DELAY_MS = 1_100;
const MAX_429_RETRIES = 5;
const MAX_RETRY_DELAY_MS = 60_000;

export type RefreshResult = {
  snapshotDate: string;
  pagesFetched: number;
  eligibleJobs: number;
  aggregateCount: number;
  skipped: Record<string, number>;
};

let activeRefresh: Promise<RefreshResult> | undefined;

export function refreshBenchmarks(): Promise<RefreshResult> {
  if (activeRefresh) {
    return activeRefresh;
  }

  activeRefresh = performRefresh().finally(() => {
    activeRefresh = undefined;
  });
  return activeRefresh;
}

async function performRefresh(): Promise<RefreshResult> {
  const rates = await fetchUsdRates();
  const observations: MarketObservation[] = [];
  const skipped: Record<string, number> = {};
  const seenCursors = new Set<string>();
  const nowSeconds = Math.floor(Date.now() / 1_000);
  let cursor: string | undefined;
  let pagesFetched = 0;
  let eligibleJobs = 0;

  while (true) {
    if (cursor) {
      if (seenCursors.has(cursor)) {
        throw new Error("Himalayas API repeated a pagination cursor.");
      }
      seenCursors.add(cursor);
    }

    const page = await fetchHimalayasPage(cursor);
    pagesFetched += 1;
    for (const value of page.jobs) {
      const job = parseHimalayasJob(value);
      const result = createJobObservations(job, rates, nowSeconds);
      if (result.normalization.status === "skipped") {
        const reason = result.normalization.reason;
        skipped[reason] = (skipped[reason] ?? 0) + 1;
        continue;
      }
      eligibleJobs += 1;
      observations.push(...result.observations);
    }

    if (!page.nextCursor) {
      break;
    }
    if (seenCursors.has(page.nextCursor)) {
      throw new Error("Himalayas API returned a repeated pagination cursor.");
    }
    cursor = page.nextCursor;
  }

  if (observations.length === 0) {
    throw new Error(
      "Himalayas refresh produced no eligible benchmark aggregates; the previous snapshot was retained.",
    );
  }

  const snapshotDate = new Date().toISOString().slice(0, 10);
  const snapshot = aggregateObservations(observations, {
    snapshotDate,
    ...BENCHMARK_SOURCE,
  });
  await writeDuckDbSnapshot(snapshot);

  return {
    snapshotDate,
    pagesFetched,
    eligibleJobs,
    aggregateCount: snapshot.aggregates.length,
    skipped,
  };
}

async function fetchHimalayasPage(
  cursor: string | undefined,
): Promise<{ jobs: unknown[]; nextCursor?: string }> {
  const url = new URL(HIMALAYAS_API_URL);
  url.searchParams.set("limit", String(PAGE_LIMIT));
  if (cursor) {
    url.searchParams.set("cursor", cursor);
  }
  const body = await fetchJson(url, apiHeaders());
  if (!body || typeof body !== "object") {
    throw new Error("Himalayas API returned an invalid page.");
  }

  const response = body as {
    jobs?: unknown;
    nextCursor?: unknown;
  };
  if (!Array.isArray(response.jobs)) {
    throw new Error("Himalayas API page did not contain a jobs array.");
  }
  if (response.jobs.length > PAGE_LIMIT) {
    throw new Error(`Himalayas API exceeded the ${PAGE_LIMIT}-job page limit.`);
  }
  if (
    response.nextCursor !== undefined &&
    response.nextCursor !== null &&
    typeof response.nextCursor !== "string"
  ) {
    throw new Error("Himalayas API page contained an invalid next cursor.");
  }

  return {
    jobs: response.jobs,
    nextCursor:
      typeof response.nextCursor === "string" && response.nextCursor.length > 0
        ? response.nextCursor
        : undefined,
  };
}

async function fetchUsdRates(): Promise<Record<string, CurrencyRate>> {
  const body = await fetchJson(new URL(FRANKFURTER_API_URL), {});
  if (!Array.isArray(body)) {
    throw new Error("Frankfurter returned an invalid rates response.");
  }

  const rates: Record<string, CurrencyRate> = {
    USD: { rate: 1, date: new Date().toISOString().slice(0, 10) },
  };
  for (const value of body) {
    if (!value || typeof value !== "object") {
      throw new Error("Frankfurter returned an invalid rate record.");
    }
    const record = value as {
      date?: unknown;
      quote?: unknown;
      rate?: unknown;
    };
    if (
      typeof record.quote !== "string" ||
      typeof record.date !== "string" ||
      typeof record.rate !== "number" ||
      !Number.isFinite(record.rate) ||
      record.rate <= 0
    ) {
      throw new Error("Frankfurter returned a malformed rate record.");
    }
    rates[record.quote.toUpperCase()] = {
      rate: record.rate,
      date: record.date,
    };
  }
  return rates;
}

async function fetchJson(url: URL, headers: HeadersInit): Promise<unknown> {
  for (let retry = 0; ; retry += 1) {
    await sleep(REQUEST_DELAY_MS);
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 429) {
      if (retry >= MAX_429_RETRIES) {
        throw new Error(`Rate limit retry budget exhausted for ${url.origin}.`);
      }
      const exponentialDelay = Math.min(1_000 * 2 ** retry, MAX_RETRY_DELAY_MS);
      await sleep(Math.max(exponentialDelay, retryAfterMilliseconds(response)));
      continue;
    }
    if (!response.ok) {
      throw new Error(`Request to ${url.origin} failed with HTTP ${response.status}.`);
    }
    return response.json() as Promise<unknown>;
  }
}

function retryAfterMilliseconds(response: Response): number {
  const retryAfter = response.headers.get("retry-after");
  if (!retryAfter) {
    return 0;
  }

  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1_000;
  }

  const timestamp = Date.parse(retryAfter);
  return Number.isFinite(timestamp)
    ? Math.max(timestamp - Date.now(), 0)
    : 0;
}

function apiHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    accept: "application/json",
  };
  const apiKey = process.env.HIMALAYAS_API_KEY?.trim();
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function parseHimalayasJob(value: unknown): HimalayasJob {
  if (!value || typeof value !== "object") {
    throw new Error("Himalayas API returned a job with an invalid shape.");
  }
  const job = value as Record<string, unknown>;
  return {
    employmentType:
      typeof job.employmentType === "string" ? job.employmentType : "",
    minSalary: nullableNumber(job.minSalary),
    maxSalary: nullableNumber(job.maxSalary),
    salaryPeriod:
      typeof job.salaryPeriod === "string" ? job.salaryPeriod : "annual",
    currency: typeof job.currency === "string" ? job.currency : null,
    expiryDate: nullableNumber(job.expiryDate),
    locationRestrictions: stringArray(job.locationRestrictions),
    categories: stringArray(job.categories),
    parentCategories: stringArray(job.parentCategories),
  };
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("Himalayas API returned a non-numeric salary or expiry field.");
  }
  return value;
}

function stringArray(value: unknown): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (
    !Array.isArray(value) ||
    !value.every((entry): entry is string => typeof entry === "string")
  ) {
    throw new Error("Himalayas API returned a malformed category or location list.");
  }
  return value;
}
