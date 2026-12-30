import { describe, expect, it } from "vitest";
import {
  createSessionCookieValue,
  verifySessionCookieValue,
} from "../../src/core/session-cookie";

const sessionId = "8e5d01d1-f89b-4e50-ae3f-a40b6c6991ef";
const secret = "test-session-secret";

describe("session cookie signature", () => {
  it("memverifikasi cookie yang ditandatangani", () => {
    const cookieValue = createSessionCookieValue(sessionId, secret);

    expect(verifySessionCookieValue(cookieValue, secret)).toEqual({
      sessionId,
      signature: expect.any(String),
    });
  });

  it("menolak cookie yang diubah", () => {
    const cookieValue = createSessionCookieValue(sessionId, secret);
    const changedValue = `${cookieValue.slice(0, -1)}${cookieValue.endsWith("0") ? "1" : "0"}`;

    expect(verifySessionCookieValue(changedValue, secret)).toBeNull();
  });

  it.each([
    "",
    "not-a-cookie",
    "8e5d01d1-f89b-4e50-ae3f-a40b6c6991ef.invalid",
    "00000000-0000-0000-0000-000000000000.".concat("a".repeat(64)),
  ])("menolak format cookie tidak valid (%s)", (cookieValue) => {
    expect(verifySessionCookieValue(cookieValue, secret)).toBeNull();
  });
});
