import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  output: "standalone",
  serverExternalPackages: ["@duckdb/node-api"],
  outputFileTracingIncludes: {
    "/*": [
      "./node_modules/.pnpm/@duckdb*/**/*",
      "./data/benchmarks.fallback.json",
    ],
  },
};

export default nextConfig;
