export function register(): void {
  if (
    process.env.NEXT_RUNTIME !== "nodejs" ||
    process.env.NEXT_PHASE === "phase-production-build"
  ) {
    return;
  }

  void import("./market/scheduler")
    .then(({ startMarketRefreshScheduler }) => {
      startMarketRefreshScheduler();
    })
    .catch((error: unknown) => {
      console.error("Could not start the market benchmark scheduler.", error);
    });
}
