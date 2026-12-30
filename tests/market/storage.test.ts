import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { afterEach, describe, expect, it } from "vitest";
import {
  type BenchmarkSnapshot,
} from "../../src/market";
import {
  loadBenchmarkSnapshot,
  writeDuckDbSnapshot,
  writeFallbackSnapshot,
} from "../../src/market/storage";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

function createSnapshot(snapshotDate: string): BenchmarkSnapshot {
  return {
    version: 1,
    snapshotDate,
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
        n: 12,
        fxDate: "2026-12-29",
      },
    ],
  };
}

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "takar-market-"));
  temporaryDirectories.push(directory);
  return directory;
}

describe("benchmark snapshot storage", () => {
  it("atomically replaces DuckDB snapshots and opens them read-only", async () => {
    const directory = await createTemporaryDirectory();
    const databasePath = join(directory, "benchmarks.duckdb");
    const firstSnapshot = createSnapshot("2026-12-30");
    await writeDuckDbSnapshot(firstSnapshot, databasePath);
    await writeDuckDbSnapshot(createSnapshot("2026-12-31"), databasePath);

    expect(await loadBenchmarkSnapshot(databasePath)).toEqual(
      createSnapshot("2026-12-31"),
    );

    const instance = await DuckDBInstance.create(databasePath, {
      access_mode: "READ_ONLY",
    });
    const connection = await instance.connect();
    try {
      await expect(
        connection.run("CREATE TABLE should_not_be_created (id INTEGER)"),
      ).rejects.toThrow();
    } finally {
      connection.closeSync();
      instance.closeSync();
    }
  });

  it("retains the existing database when a replacement snapshot is empty", async () => {
    const directory = await createTemporaryDirectory();
    const databasePath = join(directory, "benchmarks.duckdb");
    const snapshot = createSnapshot("2026-12-30");
    await writeDuckDbSnapshot(snapshot, databasePath);

    await expect(
      writeDuckDbSnapshot({ ...snapshot, aggregates: [] }, databasePath),
    ).rejects.toThrow(/empty snapshot/);
    await expect(loadBenchmarkSnapshot(databasePath)).resolves.toEqual(snapshot);
  });

  it("loads the aggregate-only JSON fallback when DuckDB is missing", async () => {
    const directory = await createTemporaryDirectory();
    const snapshot = createSnapshot("2026-12-30");
    const fallbackPath = join(directory, "benchmarks.fallback.json");
    await writeFallbackSnapshot(snapshot, fallbackPath);

    await expect(
      loadBenchmarkSnapshot(join(directory, "missing.duckdb"), fallbackPath),
    ).resolves.toEqual(snapshot);
  });
});
