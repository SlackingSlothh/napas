import { timingSafeEqual } from "node:crypto";
import { eq, gt, lt, and } from "drizzle-orm";
import { cookies } from "next/headers";
import { verifySessionCookieValue } from "../core/session-cookie";
import { db } from "../db";
import { sessions } from "../db/schema";

export const SESSION_COOKIE_NAME = "takar_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_REFRESH_INTERVAL_MS = 60 * 60 * 1000;

export type DemoSession = typeof sessions.$inferSelect;

export function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required");
  return secret;
}

export async function findSessionByCookie(
  cookieValue: string | undefined,
  now = new Date(),
): Promise<DemoSession | null> {
  if (!cookieValue) return null;
  const verified = verifySessionCookieValue(cookieValue, getSessionSecret());
  if (!verified) return null;

  const [session] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.id, verified.sessionId))
    .limit(1);

  if (
    !session ||
    session.expiresAt.getTime() <= now.getTime() ||
    !/^[\da-f]{64}$/i.test(session.tokenSig)
  ) {
    return null;
  }

  const storedSignature = Buffer.from(session.tokenSig, "hex");
  const cookieSignature = Buffer.from(verified.signature, "hex");
  if (
    storedSignature.length !== cookieSignature.length ||
    !timingSafeEqual(storedSignature, cookieSignature)
  ) {
    return null;
  }
  return session;
}

export async function refreshSessionIfDue(
  session: DemoSession,
  now = new Date(),
): Promise<boolean> {
  const refreshBefore = new Date(now.getTime() - SESSION_REFRESH_INTERVAL_MS);
  if (session.lastSeenAt.getTime() >= refreshBefore.getTime()) return false;

  const refreshed = await db
    .update(sessions)
    .set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) })
    .where(
      and(
        eq(sessions.id, session.id),
        eq(sessions.tokenSig, session.tokenSig),
        lt(sessions.lastSeenAt, refreshBefore),
        gt(sessions.expiresAt, now),
      ),
    )
    .returning({ id: sessions.id });
  return refreshed.length > 0;
}

export async function getSession(): Promise<DemoSession | null> {
  const cookieStore = await cookies();
  return findSessionByCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
}
