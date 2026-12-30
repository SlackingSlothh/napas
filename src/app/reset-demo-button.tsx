"use client";

import { useState } from "react";

export function ResetDemoButton() {
  const [isResetting, setIsResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function resetDemo() {
    setIsResetting(true);
    setError(null);
    try {
      const response = await fetch("/api/demo/reset", { method: "POST" });
      if (!response.ok) {
        throw new Error(`Reset gagal (HTTP ${response.status})`);
      }
      window.location.reload();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Reset data demo gagal",
      );
      setIsResetting(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <button
        className="rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-wait disabled:opacity-60"
        disabled={isResetting}
        onClick={resetDemo}
        type="button"
      >
        {isResetting ? "Mereset..." : "Reset Data Demo"}
      </button>
      {error ? (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
