import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createSessionCookieValue } from "./core/session-cookie";
import { db } from "./db";
import { seedSession } from "./db/seed";
import {
  findSessionByCookie,
  getSessionSecret,
  refreshSessionIfDue,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from "./lib/session";

export async function proxy(request: NextRequest) {
  const secret = getSessionSecret();
  let cookieValue = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await findSessionByCookie(cookieValue);
  let shouldSetCookie = false;

  if (!session) {
    const sessionId = randomUUID();
    cookieValue = createSessionCookieValue(sessionId, secret);
    const signature = cookieValue.split(".")[1];
    await seedSession(db, sessionId, { tokenSig: signature });
    shouldSetCookie = true;
  } else if (await refreshSessionIfDue(session)) {
    shouldSetCookie = true;
  }

  const requestHeaders = new Headers(request.headers);
  if (shouldSetCookie && cookieValue) {
    const cookies = request.cookies
      .getAll()
      .filter((cookie) => cookie.name !== SESSION_COOKIE_NAME)
      .map((cookie) => `${cookie.name}=${cookie.value}`);
    cookies.push(`${SESSION_COOKIE_NAME}=${cookieValue}`);
    requestHeaders.set("cookie", cookies.join("; "));
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  if (shouldSetCookie && cookieValue) {
    response.cookies.set(SESSION_COOKIE_NAME, cookieValue, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: !isLocalhost(request.nextUrl.hostname),
      maxAge: SESSION_TTL_MS / 1000,
    });
  }
  return response;
}

function isLocalhost(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);
}

export const config = {
  matcher: [
    {
      source: "/((?!api(?:/|$)|_next(?:/|$)|.*\\.[^/]+$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
