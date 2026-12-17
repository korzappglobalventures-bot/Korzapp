import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  RazorpayApiError,
  RazorpayConfigError,
  RazorpayHttp,
  WIRE_KINDS,
  assertPaise,
  constantTimeEqual,
  guardKeyId,
  hmacSha256Hex,
  keyMode,
  orderReceipt,
  parseSecretList,
  verifyCheckoutSignature,
  verifyRazorpaySignature,
  wireKey,
} from "./razorpay-http.js";
import { FAKE_SECRET, FAKE_SECRET_OLD, events, signed } from "./razorpay-fixtures.js";

describe("signature on the RAW body", () => {
  it("accepts the exact text, rejects a re-serialised one", async () => {
    // Razorpay's body has spaces and key order we would not reproduce; JSON.parse + JSON.stringify changes the bytes
    const raw =
      '{"event":"payment.captured",  "payload":{"payment":{"entity":{"id":"pay_1","amount":100}}}}';
    const sig = await hmacSha256Hex(FAKE_SECRET, raw);
    expect(await verifyRazorpaySignature(raw, sig, [FAKE_SECRET])).toBe(true);
    const reserialised = JSON.stringify(JSON.parse(raw));
    expect(reserialised).not.toBe(raw);
    expect(await verifyRazorpaySignature(reserialised, sig, [FAKE_SECRET])).toBe(false);
  });
  it("rejects a tampered body, a wrong secret, a missing or malformed header, an empty list", async () => {
    const { raw, headers } = await signed(events.captured());
    const sig = headers["x-razorpay-signature"];
    expect(await verifyRazorpaySignature(raw + " ", sig, [FAKE_SECRET])).toBe(false);
    expect(await verifyRazorpaySignature(raw, sig, ["other"])).toBe(false);
    expect(await verifyRazorpaySignature(raw, undefined, [FAKE_SECRET])).toBe(false);
    expect(await verifyRazorpaySignature(raw, "xyz", [FAKE_SECRET])).toBe(false);
    expect(await verifyRazorpaySignature(raw, sig, [])).toBe(false);
  });
  it("accepts the old OR the new secret during a rotation, and neither after the old is dropped", async () => {
    const withOld = await signed(events.captured(), FAKE_SECRET_OLD);
    const withNew = await signed(events.captured(), FAKE_SECRET);
    const list = parseSecretList(`${FAKE_SECRET}, ${FAKE_SECRET_OLD},`);
    expect(list).toEqual([FAKE_SECRET, FAKE_SECRET_OLD]);
    expect(
      await verifyRazorpaySignature(withOld.raw, withOld.headers["x-razorpay-signature"], list),
    ).toBe(true);
    expect(
      await verifyRazorpaySignature(withNew.raw, withNew.headers["x-razorpay-signature"], list),
    ).toBe(true);
    expect(
      await verifyRazorpaySignature(withOld.raw, withOld.headers["x-razorpay-signature"], [
        FAKE_SECRET,
      ]),
    ).toBe(false);
  });
  it("matches Node's own HMAC (Web Crypto parity)", async () => {
    const { createHmac } = await import("node:crypto");
    expect(await hmacSha256Hex("k", "body")).toBe(
      createHmac("sha256", "k").update("body").digest("hex"),
    );
  });
  it("constantTimeEqual", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
  });
});

describe("wire keys", () => {
  const U = (n: number) =>
    `${String(n).padStart(8, "0")}-aaaa-7bbb-8ccc-${String(n).padStart(12, "0")}`;
  // every business-key shape in the repo: 0039/0044 'refund:{attempt}:late', 0044 default 'rf_{reason}_{intent}_{shipment|all}',
  // 0045 'rf_cancel_{order}' and 'rf_reject_{shipment}', 0132 'rf_return_{return}', 0134 'claim:{return}' (claim cost legs reuse the
  // return refund; the key is listed so a future refund of a claim still fits), plus the plan's 'rf_dup_{attempt}'
  const shapes: Array<[(typeof WIRE_KINDS)[number], string]> = [];
  for (let i = 1; i <= 40; i++) {
    shapes.push(["rl", `refund:${U(i)}:late`]);
    shapes.push(["rc", `rf_cancel_${U(i)}`]);
    shapes.push(["rc", `rf_reject_${U(i)}`]);
    shapes.push(["rf", `rf_return_${U(i)}`]);
    shapes.push(["rd", `rf_dup_${U(i)}`]);
    shapes.push(["rg", `claim:${U(i)}`]);
    for (const reason of ["cancel", "return", "late_capture", "rto", "goodwill", "claim"]) {
      shapes.push(["rf", `rf_${reason}_${U(i)}_${U(i + 100)}`]);
      shapes.push(["rf", `rf_${reason}_${U(i)}_all`]);
    }
  }
  it("is 34 chars, within every Razorpay key limit (<= 36), and never collides across all shapes", async () => {
    const seen = new Map<string, string>();
    for (const [kind, key] of shapes) {
      const w = await wireKey(kind, key);
      expect(w).toHaveLength(34);
      expect(w).toMatch(/^[a-z]{2}[0-9a-f]{32}$/);
      expect(seen.get(w)).toBeUndefined();
      seen.set(w, key);
    }
    expect(seen.size).toBe(shapes.length);
  });
  it("is kind + first 32 hex of sha256(business key): the SQL check constraint computes the same", async () => {
    const key = `rf_return_${U(7)}`;
    expect(await wireKey("rf", key)).toBe(
      "rf" + createHash("sha256").update(key, "utf8").digest("hex").slice(0, 32),
    );
  });
  it("rejects an unknown kind and an empty key; the same business key under another kind differs", async () => {
    await expect(wireKey("zz" as never, "k")).rejects.toThrow(RazorpayConfigError);
    await expect(wireKey("rf", "")).rejects.toThrow(RazorpayConfigError);
    expect(await wireKey("rf", "k")).not.toBe(await wireKey("rc", "k"));
  });
  it("order receipt is 35 to 38 chars and carries the attempt", () => {
    const r = orderReceipt("33333333-3333-7333-8333-333333333333", 1);
    expect(r).toBe("pi333333333333733383333333333333331");
    expect(r.length).toBeGreaterThanOrEqual(35);
    expect(orderReceipt("33333333-3333-7333-8333-333333333333", 1234)).toHaveLength(38);
    expect(() => orderReceipt("not-a-uuid", 1)).toThrow(RazorpayConfigError);
    expect(() => orderReceipt("33333333-3333-7333-8333-333333333333", 0)).toThrow(
      RazorpayConfigError,
    );
  });
});

describe("amounts and the key guard", () => {
  it("only positive safe integers reach the wire", () => {
    expect(assertPaise(1)).toBe(1);
    for (const bad of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      expect(() => assertPaise(bad)).toThrow(RazorpayConfigError);
  });
  it("test key allowed outside production; live allowed ONLY in production; test refused in production; garbage refused", () => {
    expect(keyMode("rzp_test_AbCdEf123456")).toBe("test");
    expect(keyMode("rzp_live_AbCdEf123456")).toBe("live");
    expect(keyMode("rzp_x")).toBeNull();
    expect(guardKeyId("rzp_test_AbCdEf123456", "development")).toBe("test");
    expect(guardKeyId("rzp_test_AbCdEf123456", "test")).toBe("test");
    expect(() => guardKeyId("rzp_live_AbCdEf123456", "development")).toThrow(/live/);
    expect(() => guardKeyId("rzp_live_AbCdEf123456", "test")).toThrow(/live/);
    expect(guardKeyId("rzp_live_AbCdEf123456", "production")).toBe("live");
    expect(() => guardKeyId("rzp_test_AbCdEf123456", "production")).toThrow(/production/);
    expect(() => guardKeyId("whatever", "development")).toThrow(RazorpayConfigError);
    try {
      guardKeyId("rzp_live_SECRETSECRET1", "development");
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("SECRETSECRET1"); // the key is never echoed
    }
  });
});

describe("RazorpayHttp", () => {
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  it("sends Basic auth and JSON, with the version in the path", async () => {
    const f = vi.fn(async () => ok({ id: "order_1" }));
    const c = new RazorpayHttp({
      keyId: "rzp_test_AAAAAA",
      keySecret: "sec",
      fetch: f as unknown as typeof fetch,
    });
    await c.request("POST", "/v1/orders", { body: { amount: 100 }, query: { a: 1, b: undefined } });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.razorpay.com/v1/orders?a=1");
    expect((init.headers as Record<string, string>)["authorization"]).toBe(
      "Basic " + Buffer.from("rzp_test_AAAAAA:sec").toString("base64"),
    );
    expect(init.body).toBe('{"amount":100}');
  });
  it("turns an error body into a RazorpayApiError without the request, key or headers", async () => {
    const f = vi.fn(async () =>
      ok(
        {
          error: {
            code: "BAD_REQUEST_ERROR",
            description: "bad",
            reason: "r",
            source: "business",
            step: "s",
            field: "amount",
          },
        },
        400,
      ),
    );
    const c = new RazorpayHttp({
      keyId: "rzp_test_AAAAAA",
      keySecret: "topsecret",
      fetch: f as unknown as typeof fetch,
    });
    const err = await c
      .request("POST", "/v1/orders", { body: { amount: 1 } })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RazorpayApiError);
    const e = err as RazorpayApiError;
    expect([e.status, e.code, e.field, e.retryable]).toEqual([
      400,
      "BAD_REQUEST_ERROR",
      "amount",
      false,
    ]);
    expect(JSON.stringify(e) + e.message).not.toContain("topsecret");
  });
  it("marks 5xx, 429 and network failures retryable; refuses a path outside /v1 and /v2", async () => {
    const mk = (f: unknown) =>
      new RazorpayHttp({ keyId: "rzp_test_AAAAAA", keySecret: "s", fetch: f as typeof fetch });
    for (const st of [429, 500, 503]) {
      const e = (await mk(async () => ok({}, st))
        .request("GET", "/v1/x")
        .catch((x: unknown) => x)) as RazorpayApiError;
      expect(e.retryable).toBe(true);
    }
    const net = (await mk(async () => {
      throw new Error("boom");
    })
      .request("GET", "/v1/x")
      .catch((x: unknown) => x)) as RazorpayApiError;
    expect([net.status, net.retryable]).toEqual([0, true]);
    await expect(mk(async () => ok({})).request("GET", "https://evil/x")).rejects.toThrow(
      RazorpayConfigError,
    );
    await expect(mk(async () => ok({})).request("GET", "/v3/x")).rejects.toThrow(
      RazorpayConfigError,
    );
  });
});

describe("checkout success-callback signature (order_id|payment_id under the KEY secret)", () => {
  it("accepts the documented formula and nothing else", async () => {
    const sig = await hmacSha256Hex("key_secret_fake", "order_A|pay_B");
    expect(await verifyCheckoutSignature("order_A", "pay_B", sig, "key_secret_fake")).toBe(true);
    expect(
      await verifyCheckoutSignature("order_A", "pay_B", sig.toUpperCase(), "key_secret_fake"),
    ).toBe(true);
    expect(await verifyCheckoutSignature("order_X", "pay_B", sig, "key_secret_fake")).toBe(false);
    expect(await verifyCheckoutSignature("order_A", "pay_X", sig, "key_secret_fake")).toBe(false);
    expect(await verifyCheckoutSignature("order_A", "pay_B", sig, "other_secret")).toBe(false);
    expect(await verifyCheckoutSignature("order_A", "pay_B", "short", "key_secret_fake")).toBe(
      false,
    );
    expect(await verifyCheckoutSignature("order_A", "pay_B", null, "key_secret_fake")).toBe(false);
    expect(await verifyCheckoutSignature("order_A", "pay_B", sig, "")).toBe(false);
  });
});
