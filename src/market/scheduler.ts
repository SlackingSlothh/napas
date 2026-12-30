import { stat } from "node:fs/promises";
import { getDuckDbPath } from "./storage";
import { refreshBenchmarks } from "./refresh";

const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1_000;
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1_000;

let schedulerStarted = false;

export async function refreshIfStale(): Promise<boolean> {
  const path = getDuckDbPath();
  try {
    const file = await stat(path);
    if (Date.now() - file.mtimeMs <= STALE_AFTER_MS) {
      return false;
    }
  } catch (error) {
    if (!isNodeError(error, "ENOENT")) {
      throw error;
    }
  }

  await refreshBenchmarks();
  return true;
}

export function startMarketRefreshScheduler(): void {
  if (schedulerStarted) {
    return;
  }
  schedulerStarted = true;

  const initialRefresh = setTimeout(() => {
    void refreshIfStale().catch((error: unknown) => {
      console.error("Initial market benchmark refresh failed.", error);
    });
  }, 0);
  initialRefresh.unref();

  const interval = setInterval(() => {
    void refreshIfStale().catch((error: unknown) => {
      console.error("Scheduled market benchmark refresh failed.", error);
    });
  }, REFRESH_INTERVAL_MS);
  interval.unref();
}

function isNodeError(
  error: unknown,
  code: string,
): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error && error.code === code;
}
