import { resolveBenchmark, type BenchmarkRequest } from "./index";
import { loadBenchmarkSnapshot } from "./storage";

export async function queryBenchmark(
  request: BenchmarkRequest,
): Promise<ReturnType<typeof resolveBenchmark>> {
  const snapshot = await loadBenchmarkSnapshot();
  return resolveBenchmark(snapshot, request);
}
