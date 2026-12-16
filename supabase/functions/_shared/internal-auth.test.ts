import { describe, expect, it } from "vitest";
import {
  internalSecretsFromEnv,
  MemoryNonceStore,
  signInternalToken,
  timingSafeEqualHex,
  verifyInternalToken,
} from "./internal-auth.ts";

const SECRET = "s".repeat(40);
const OLD = "o".repeat(40);
const BODY = JSON.stringify({ seller_id: "x" });
const T0 = new Date("2026-12-16T10:00:00Z");
const at = (s: number) => new Date(T0.getTime() + s * 1000);
const sign = (o: Partial<Parameters<typeof signInternalToken>[0]> = {}) =>
  signInternalToken({ secret: SECRET, purpose: "razorpay-link-seller", body: BODY, now: T0, ...o });
const verify = (token: string | null, o: Partial<Parameters<typeof verifyInternalToken>[0]> = {}) =>
  verifyInternalToken({
    secrets: [SECRET],
    purpose: "razorpay-link-seller",
    token,
    body: BODY,
    now: T0,
    ...o,
  });

describe("internal auth token", () => {
  it("accepts a fresh token and survives a 60 s window", async () => {
    const t = await sign();
    expect(await verify(t)).toEqual({ ok: true });
    expect(await verify(t, { now: at(60) })).toEqual({ ok: true });
  });
  it("expires after 60 s and refuses a token from the future", async () => {
    const t = await sign();
    expect(await verify(t, { now: at(61) })).toEqual({ ok: false, reason: "expired" });
    expect(await verify(await sign({ now: at(30) }))).toEqual({ ok: false, reason: "future" });
    expect(await verify(await sign({ now: at(4) }))).toEqual({ ok: true });
  });
  it("detects tampering: body, purpose, timestamp, nonce, signature, secret", async () => {
    const t = await sign();
    expect(await verify(t, { body: BODY + " " })).toEqual({ ok: false, reason: "bad_signature" });
    expect(await verify(t, { purpose: "other-function" })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    const [v, ts, nonce, sig] = t.split(".");
    expect(await verify([v, String(Number(ts) + 1), nonce, sig].join("."))).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(await verify([v, ts, "0".repeat(32), sig].join("."))).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(await verify([v, ts, nonce, "0".repeat(64)].join("."))).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(await verify(t, { secrets: ["x".repeat(40)] })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
  it("replay inside the window is refused when a nonce store is given", async () => {
    const nonces = new MemoryNonceStore(() => T0.getTime());
    const t = await sign();
    expect(await verify(t, { nonces })).toEqual({ ok: true });
    expect(await verify(t, { nonces })).toEqual({ ok: false, reason: "replayed" });
  });
  it("a forged token does not poison the nonce store", async () => {
    const nonces = new MemoryNonceStore(() => T0.getTime());
    const t = await sign({ nonce: "ab".repeat(16) });
    const forged = t.slice(0, -4) + "0000";
    expect((await verify(forged, { nonces })).ok).toBe(false);
    expect(await verify(t, { nonces })).toEqual({ ok: true });
  });
  it("missing, malformed and no-secret cases", async () => {
    expect(await verify(null)).toEqual({ ok: false, reason: "missing" });
    expect(await verify("garbage")).toEqual({ ok: false, reason: "malformed" });
    expect(await verify(await sign(), { secrets: [] })).toEqual({ ok: false, reason: "no_secret" });
    expect(await verify(await sign(), { secrets: ["short"] })).toEqual({
      ok: false,
      reason: "no_secret",
    });
  });
  it("rotation: the previous secret still verifies, a short one cannot sign", async () => {
    const t = await sign({ secret: OLD });
    expect(await verify(t, { secrets: [SECRET, OLD] })).toEqual({ ok: true });
    await expect(sign({ secret: "short" })).rejects.toThrow();
  });
  it("compares in constant time shape and reads env names", () => {
    expect(timingSafeEqualHex("ab", "ab")).toBe(true);
    expect(timingSafeEqualHex("ab", "ac")).toBe(false);
    expect(timingSafeEqualHex("ab", "abc")).toBe(false);
    expect(
      internalSecretsFromEnv({
        INTERNAL_FUNCTION_HMAC_SECRET: ` ${SECRET} `,
        INTERNAL_FUNCTION_HMAC_SECRET_PREVIOUS: "",
      }),
    ).toEqual([SECRET]);
  });
});
