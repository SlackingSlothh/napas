import { createHmac, timingSafeEqual } from "node:crypto";

const UUID_V4_PATTERN =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const SIGNATURE_PATTERN = /^[\da-f]{64}$/i;

export function createSessionCookieValue(
  sessionId: string,
  secret: string,
): string {
  if (!UUID_V4_PATTERN.test(sessionId)) {
    throw new TypeError("sessionId must be a UUID v4");
  }
  if (!secret) throw new TypeError("SESSION_SECRET must not be empty");

  const signature = createHmac("sha256", secret)
    .update(sessionId)
    .digest("hex");
  return `${sessionId}.${signature}`;
}

export function verifySessionCookieValue(
  cookieValue: string,
  secret: string,
): { sessionId: string; signature: string } | null {
  const parts = cookieValue.split(".");
  if (
    parts.length !== 2 ||
    !UUID_V4_PATTERN.test(parts[0]) ||
    !SIGNATURE_PATTERN.test(parts[1]) ||
    !secret
  ) {
    return null;
  }

  const expected = Buffer.from(
    createHmac("sha256", secret).update(parts[0]).digest("hex"),
    "hex",
  );
  const provided = Buffer.from(parts[1], "hex");
  if (!timingSafeEqual(expected, provided)) return null;

  return { sessionId: parts[0], signature: parts[1] };
}
