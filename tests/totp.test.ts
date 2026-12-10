import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs helper without types
import { base32Decode, totp } from "../scripts/totp-core.mjs";

const secret = Buffer.from("12345678901234567890", "ascii");

describe("scripts/totp-core (RFC 6238 SHA1 vectors, last 6 of the 8-digit values)", () => {
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
    [20000000000, "353130"],
  ])("T=%i -> %s", (t, code) => {
    expect(totp(secret, t)).toBe(code);
  });

  it("decodes base32 (case, spaces, padding)", () => {
    expect(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq").toString("ascii")).toBe(
      "12345678901234567890",
    );
  });
});
