import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { splitSecrets, verifyStandardWebhook } from "./standard-webhooks.ts";

// Test secrets are random throwaways, not credentials.
const KEY_A = Buffer.from("0123456789abcdef0123456789abcdef");
const KEY_B = Buffer.from("fedcba9876543210fedcba9876543210");
const SECRET_A = `v1,whsec_${KEY_A.toString("base64")}`;
const SECRET_B = `v1,whsec_${KEY_B.toString("base64")}`;

const NOW = 1_800_000_000;
const BODY = '{"user":{"phone":"+919999900001"},"sms":{"otp":"123456"}}';

/** Independent signer (node:crypto), so the test does not just mirror the implementation. */
function sign(key: Buffer, id: string, ts: number, body: string): string {
  return `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}`;
}

function headers(sig: string, ts: number = NOW, id = "msg_1"): Headers {
  return new Headers({
    "webhook-id": id,
    "webhook-timestamp": String(ts),
    "webhook-signature": sig,
  });
}

const bytes = (s: string) => new TextEncoder().encode(s);
const base = { rawBody: bytes(BODY), nowSeconds: NOW };

describe("verifyStandardWebhook", () => {
  it("accepts a correctly signed payload", async () => {
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers(sign(KEY_A, "msg_1", NOW, BODY)),
    });
    expect(r).toEqual({ ok: true });
  });

  it("matches the published Standard Webhooks test vector", async () => {
    const body = '{"test": 2432232314}';
    const r = await verifyStandardWebhook({
      secrets: ["whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"],
      headers: headers(
        "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
        1614265330,
        "msg_p5jXN8AQM9LWM0D4loKWxJek",
      ),
      rawBody: bytes(body),
      nowSeconds: 1614265330,
    });
    expect(r).toEqual({ ok: true });
  });

  it("rejects a tampered body", async () => {
    const r = await verifyStandardWebhook({
      ...base,
      rawBody: bytes(BODY.replace("123456", "654321")),
      secrets: [SECRET_A],
      headers: headers(sign(KEY_A, "msg_1", NOW, BODY)),
    });
    expect(r).toEqual({ ok: false, reason: "no_valid_signature" });
  });

  it("rejects a different webhook-id than the one signed", async () => {
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers(sign(KEY_A, "msg_1", NOW, BODY), NOW, "msg_other"),
    });
    expect(r).toEqual({ ok: false, reason: "no_valid_signature" });
  });

  it("rejects a signature made with another secret", async () => {
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers(sign(KEY_B, "msg_1", NOW, BODY)),
    });
    expect(r).toEqual({ ok: false, reason: "no_valid_signature" });
  });

  it("accepts either secret during rotation", async () => {
    const secrets = [SECRET_A, SECRET_B];
    for (const key of [KEY_A, KEY_B]) {
      const r = await verifyStandardWebhook({
        ...base,
        secrets,
        headers: headers(sign(key, "msg_1", NOW, BODY)),
      });
      expect(r).toEqual({ ok: true });
    }
  });

  it("accepts when any of several space-separated signatures matches", async () => {
    const header = `v1,AAAA ${sign(KEY_A, "msg_1", NOW, BODY)} v2,ignored`;
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers(header),
    });
    expect(r).toEqual({ ok: true });
  });

  it("rejects a stale timestamp even when the signature is valid", async () => {
    const ts = NOW - 301;
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers(sign(KEY_A, "msg_1", ts, BODY), ts),
    });
    expect(r).toEqual({ ok: false, reason: "timestamp_out_of_tolerance" });
  });

  it("rejects a timestamp too far in the future", async () => {
    const ts = NOW + 301;
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers(sign(KEY_A, "msg_1", ts, BODY), ts),
    });
    expect(r).toEqual({ ok: false, reason: "timestamp_out_of_tolerance" });
  });

  it("accepts a timestamp exactly at the tolerance edge", async () => {
    const ts = NOW - 300;
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers(sign(KEY_A, "msg_1", ts, BODY), ts),
    });
    expect(r).toEqual({ ok: true });
  });

  it.each(["webhook-id", "webhook-timestamp", "webhook-signature"])(
    "rejects when %s is missing",
    async (name) => {
      const h = headers(sign(KEY_A, "msg_1", NOW, BODY));
      h.delete(name);
      const r = await verifyStandardWebhook({ ...base, secrets: [SECRET_A], headers: h });
      expect(r).toEqual({ ok: false, reason: "missing_headers" });
    },
  );

  it("rejects a non-numeric timestamp", async () => {
    const h = headers(sign(KEY_A, "msg_1", NOW, BODY));
    h.set("webhook-timestamp", "yesterday");
    const r = await verifyStandardWebhook({ ...base, secrets: [SECRET_A], headers: h });
    expect(r).toEqual({ ok: false, reason: "bad_timestamp" });
  });

  it("ignores malformed signature entries without throwing", async () => {
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers("v1,!!!not-base64!!! nocomma v1,"),
    });
    expect(r).toEqual({ ok: false, reason: "no_valid_signature" });
  });

  it("reports an unusable secret instead of accepting", async () => {
    const r = await verifyStandardWebhook({
      ...base,
      secrets: ["v1,whsec_%%%not-base64%%%", ""],
      headers: headers(sign(KEY_A, "msg_1", NOW, BODY)),
    });
    expect(r).toEqual({ ok: false, reason: "bad_secret" });
  });

  it("rejects when no secrets are configured", async () => {
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [],
      headers: headers(sign(KEY_A, "msg_1", NOW, BODY)),
    });
    expect(r).toEqual({ ok: false, reason: "bad_secret" });
  });
});

describe("verifyStandardWebhook hardening", () => {
  it("refuses a weak key even when the attacker signs with exactly that key", async () => {
    const weak = Buffer.from([0]);
    const r = await verifyStandardWebhook({
      ...base,
      secrets: ["v1,whsec_AA=="],
      headers: headers(sign(weak, "msg_1", NOW, BODY)),
    });
    expect(r).toEqual({ ok: false, reason: "bad_secret" });
  });

  it("refuses a secret without the whsec_ prefix", async () => {
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [KEY_A.toString("base64")],
      headers: headers(sign(KEY_A, "msg_1", NOW, BODY)),
    });
    expect(r).toEqual({ ok: false, reason: "bad_secret" });
  });

  it("rejects an oversized signature header", async () => {
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers(`${sign(KEY_A, "msg_1", NOW, BODY)} ${"v1,AAAA ".repeat(200)}`),
    });
    expect(r).toEqual({ ok: false, reason: "bad_signature_header" });
  });

  it("only considers the first 10 signature entries", async () => {
    const filler = Array.from({ length: 10 }, () => "v1,AAAA").join(" ");
    const r = await verifyStandardWebhook({
      ...base,
      secrets: [SECRET_A],
      headers: headers(`${filler} ${sign(KEY_A, "msg_1", NOW, BODY)}`),
    });
    expect(r).toEqual({ ok: false, reason: "no_valid_signature" });
  });

  it("verifies the raw bytes, not decoded text", async () => {
    const raw = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]);
    const sig = `v1,${createHmac("sha256", KEY_A)
      .update(Buffer.concat([Buffer.from(`msg_1.${NOW}.`), raw]))
      .digest("base64")}`;
    const r = await verifyStandardWebhook({
      rawBody: raw,
      nowSeconds: NOW,
      secrets: [SECRET_A],
      headers: headers(sig),
    });
    expect(r).toEqual({ ok: true });
  });
});

describe("splitSecrets", () => {
  it("splits on | and trims, dropping blanks", () => {
    expect(splitSecrets(" v1,whsec_a | v1,whsec_b ||")).toEqual(["v1,whsec_a", "v1,whsec_b"]);
  });
  it("returns [] for an empty value", () => {
    expect(splitSecrets("   ")).toEqual([]);
  });
});
