import { DuckDBInstance } from "@duckdb/node-api";
import { Client } from "pg";

export const dynamic = "force-dynamic";

export async function GET() {
  const duck = await DuckDBInstance.create(":memory:");
  const conn = await duck.connect();
  await conn.run("select 1");
  conn.closeSync();
  duck.closeSync();

  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query("select 1");
  await db.end();

  return Response.json({ ok: true });
}
