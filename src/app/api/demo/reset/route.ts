import { db } from "@/db";
import { resetDemoSession } from "@/db/seed";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";

export async function POST() {
  const session = await getSession();
  if (!session) {
    return Response.json({ error: "Sesi demo tidak valid" }, { status: 401 });
  }

  await resetDemoSession(db, session.id);
  return Response.json({ ok: true });
}
