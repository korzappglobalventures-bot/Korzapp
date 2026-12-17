import { describe, expect, it } from "vitest";
import { RazorpayApiError } from "../adapters/razorpay-http.js";
import { DEFAULT_BACKOFF, backoffSeconds, classifyError } from "./backoff.js";

const apiErr = (status: number) => new RazorpayApiError(status, null, null, null, null, null, null);

describe("backoffSeconds", () => {
  it("doubles from the base with full jitter and stops at the cap", () => {
    expect(backoffSeconds(1, DEFAULT_BACKOFF, () => 1)).toBe(30);
    expect(backoffSeconds(2, DEFAULT_BACKOFF, () => 1)).toBe(60);
    expect(backoffSeconds(3, DEFAULT_BACKOFF, () => 1)).toBe(120);
    expect(backoffSeconds(30, DEFAULT_BACKOFF, () => 1)).toBe(DEFAULT_BACKOFF.capSeconds);
  });
  it("jitter never goes below one second and respects the floor", () => {
    expect(backoffSeconds(1, DEFAULT_BACKOFF, () => 0)).toBeGreaterThanOrEqual(1);
    expect(backoffSeconds(1, DEFAULT_BACKOFF, () => 0, 600)).toBeGreaterThanOrEqual(600);
  });
});

describe("classifyError", () => {
  it("names the class and a floor for the Razorpay statuses, never a message", () => {
    expect(classifyError(apiErr(429))).toMatchObject({
      errorClass: "rate_limited",
      floorSeconds: 60,
    });
    expect(classifyError(apiErr(401)).floorSeconds).toBe(600);
    expect(classifyError(apiErr(0)).errorClass).toBe("network");
    expect(classifyError(apiErr(503)).errorClass).toBe("provider_5xx");
    expect(classifyError(apiErr(400)).errorClass).toBe("provider_4xx");
    expect(classifyError(new Error("secret text")).errorClass).not.toContain("secret");
  });
});
