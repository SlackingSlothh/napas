import { loadBenchmarkSnapshot, writeFallbackSnapshot } from "./storage";
import { refreshBenchmarks } from "./refresh";

async function main(): Promise<void> {
  const result = await refreshBenchmarks();
  const snapshot = await loadBenchmarkSnapshot();
  await writeFallbackSnapshot(snapshot);
  console.info(
    `Refreshed ${result.aggregateCount} aggregates from ${result.eligibleJobs} eligible jobs across ${result.pagesFetched} pages.`,
  );
}

void main().catch((error: unknown) => {
  console.error("Manual market benchmark refresh failed.", error);
  process.exitCode = 1;
});
