import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import type { JS } from "@duckdb/node-api";
import type {
  BenchmarkAggregate,
  BenchmarkDimension,
  BenchmarkSnapshot,
  GeoBucket,
} from "./index";

const TABLE_SCHEMA = `
  CREATE TABLE benchmarks (
    geo_bucket VARCHAR NOT NULL,
    dimension VARCHAR NOT NULL,
    key VARCHAR NOT NULL,
    p25 DOUBLE NOT NULL,
    p50 DOUBLE NOT NULL,
    p75 DOUBLE NOT NULL,
    n BIGINT NOT NULL,
    snapshot_date VARCHAR NOT NULL,
    fx_date VARCHAR NOT NULL,
    source VARCHAR NOT NULL,
    source_url VARCHAR NOT NULL,
    fx_source VARCHAR NOT NULL,
    fx_source_url VARCHAR NOT NULL
  )
`;

const INSERT_COLUMNS = `
  geo_bucket, dimension, key, p25, p50, p75, n, snapshot_date, fx_date,
  source, source_url, fx_source, fx_source_url
`;
const VALUES_PER_ROW = 13;
const INSERT_BATCH_SIZE = 250;

export function getDuckDbPath(): string {
  return (
    process.env.DUCKDB_PATH?.trim() ||
    join(process.cwd(), "data", "benchmarks.duckdb")
  );
}

export function getFallbackPath(): string {
  return join(process.cwd(), "data", "benchmarks.fallback.json");
}

export async function writeDuckDbSnapshot(
  snapshot: BenchmarkSnapshot,
  path = getDuckDbPath(),
): Promise<void> {
  if (snapshot.aggregates.length === 0) {
    throw new Error("Refusing to replace the benchmark database with an empty snapshot.");
  }

  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let instance: DuckDBInstance | undefined;
  let connection: Awaited<ReturnType<DuckDBInstance["connect"]>> | undefined;

  try {
    instance = await DuckDBInstance.create(temporaryPath);
    connection = await instance.connect();
    await connection.run(TABLE_SCHEMA);

    for (
      let offset = 0;
      offset < snapshot.aggregates.length;
      offset += INSERT_BATCH_SIZE
    ) {
      const batch = snapshot.aggregates.slice(
        offset,
        offset + INSERT_BATCH_SIZE,
      );
      const placeholders = batch
        .map((_, rowIndex) => {
          const firstParameter = rowIndex * VALUES_PER_ROW + 1;
          return `(${Array.from(
            { length: VALUES_PER_ROW },
            (_value, index) => `$${firstParameter + index}`,
          ).join(", ")})`;
        })
        .join(", ");
      const values = batch.flatMap((aggregate) =>
        aggregateValues(snapshot, aggregate),
      );
      await connection.run(
        `INSERT INTO benchmarks (${INSERT_COLUMNS}) VALUES ${placeholders}`,
        values,
      );
    }

    connection.closeSync();
    connection = undefined;
    instance.closeSync();
    instance = undefined;
    await rename(temporaryPath, path);
  } finally {
    connection?.closeSync();
    instance?.closeSync();
    await rm(temporaryPath, { force: true });
  }
}

export async function writeFallbackSnapshot(
  snapshot: BenchmarkSnapshot,
  path = getFallbackPath(),
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(snapshot, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
    });
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export async function loadBenchmarkSnapshot(
  databasePath = getDuckDbPath(),
  fallbackPath = getFallbackPath(),
): Promise<BenchmarkSnapshot> {
  try {
    await access(databasePath);
  } catch (error) {
    if (isNodeError(error, "ENOENT")) {
      return readFallbackSnapshot(fallbackPath);
    }
    throw error;
  }

  const instance = await DuckDBInstance.create(databasePath, {
    access_mode: "READ_ONLY",
  });
  let connection: Awaited<ReturnType<DuckDBInstance["connect"]>> | undefined;
  try {
    connection = await instance.connect();
    const reader = await connection.runAndReadAll(
      `SELECT ${INSERT_COLUMNS} FROM benchmarks`,
    );
    const rows = reader.getRowObjectsJS();
    if (rows.length === 0) {
      throw new Error(`Benchmark database at ${databasePath} contains no aggregates.`);
    }
    return snapshotFromRows(rows);
  } finally {
    connection?.closeSync();
    instance.closeSync();
  }
}

export async function readFallbackSnapshot(
  path = getFallbackPath(),
): Promise<BenchmarkSnapshot> {
  const content = await readFile(/* turbopackIgnore: true */ path, "utf8");
  const value: unknown = JSON.parse(content);
  if (!isBenchmarkSnapshot(value)) {
    throw new Error(`Fallback benchmark file at ${path} has an invalid shape.`);
  }
  return value;
}

function aggregateValues(
  snapshot: BenchmarkSnapshot,
  aggregate: BenchmarkAggregate,
): Array<string | number> {
  return [
    aggregate.geoBucket,
    aggregate.dimension,
    aggregate.key,
    aggregate.p25,
    aggregate.p50,
    aggregate.p75,
    aggregate.n,
    snapshot.snapshotDate,
    aggregate.fxDate,
    snapshot.source,
    snapshot.sourceUrl,
    snapshot.fxSource,
    snapshot.fxSourceUrl,
  ];
}

function snapshotFromRows(rows: Record<string, JS>[]): BenchmarkSnapshot {
  const first = rows[0];
  const aggregates = rows.map((row) => ({
    geoBucket: asGeoBucket(row.geo_bucket),
    dimension: asBenchmarkDimension(row.dimension),
    key: asString(row.key),
    p25: asNumber(row.p25),
    p50: asNumber(row.p50),
    p75: asNumber(row.p75),
    n: asNumber(row.n),
    fxDate: asString(row.fx_date),
  }));

  return {
    version: 1,
    snapshotDate: asString(first.snapshot_date),
    source: asString(first.source),
    sourceUrl: asString(first.source_url),
    fxSource: asString(first.fx_source),
    fxSourceUrl: asString(first.fx_source_url),
    aggregates,
  };
}

function isBenchmarkSnapshot(value: unknown): value is BenchmarkSnapshot {
  if (!value || typeof value !== "object") {
    return false;
  }
  const snapshot = value as Partial<BenchmarkSnapshot>;
  return (
    snapshot.version === 1 &&
    typeof snapshot.snapshotDate === "string" &&
    typeof snapshot.source === "string" &&
    typeof snapshot.sourceUrl === "string" &&
    typeof snapshot.fxSource === "string" &&
    typeof snapshot.fxSourceUrl === "string" &&
    Array.isArray(snapshot.aggregates) &&
    snapshot.aggregates.every(isBenchmarkAggregate)
  );
}

function isBenchmarkAggregate(value: unknown): value is BenchmarkAggregate {
  if (!value || typeof value !== "object") {
    return false;
  }
  const aggregate = value as Partial<BenchmarkAggregate>;
  return (
    (aggregate.geoBucket === "LOCAL_ID" ||
      aggregate.geoBucket === "GLOBAL_APAC") &&
    (aggregate.dimension === "skill" ||
      aggregate.dimension === "role_family") &&
    typeof aggregate.key === "string" &&
    typeof aggregate.p25 === "number" &&
    Number.isFinite(aggregate.p25) &&
    typeof aggregate.p50 === "number" &&
    Number.isFinite(aggregate.p50) &&
    typeof aggregate.p75 === "number" &&
    Number.isFinite(aggregate.p75) &&
    typeof aggregate.n === "number" &&
    Number.isInteger(aggregate.n) &&
    aggregate.n > 0 &&
    typeof aggregate.fxDate === "string"
  );
}

function asString(value: JS | undefined): string {
  if (typeof value !== "string") {
    throw new Error("Benchmark database contains a non-string value.");
  }
  return value;
}

function asNumber(value: JS | undefined): number {
  if (typeof value === "bigint") {
    const converted = Number(value);
    if (Number.isSafeInteger(converted)) {
      return converted;
    }
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("Benchmark database contains a non-numeric value.");
  }
  return value;
}

function asGeoBucket(value: JS | undefined): GeoBucket {
  if (value === "LOCAL_ID" || value === "GLOBAL_APAC") {
    return value;
  }
  throw new Error("Benchmark database contains an unknown geography bucket.");
}

function asBenchmarkDimension(value: JS | undefined): BenchmarkDimension {
  if (value === "skill" || value === "role_family") {
    return value;
  }
  throw new Error("Benchmark database contains an unknown dimension.");
}

function isNodeError(
  error: unknown,
  code: string,
): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error && error.code === code;
}
