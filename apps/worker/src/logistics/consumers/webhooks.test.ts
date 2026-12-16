import { describe, expect, it } from "vitest";
import { UnknownBookingError, applyWebhookBody } from "./webhooks.js";
import { buildHyperlocalRegistry } from "../registry.js";
import { MockHyperlocalProvider } from "../adapters/mock-provider.js";
import type { Db } from "../types.js";

const registry = buildHyperlocalRegistry({
  NODE_ENV: "test",
  MOCK_HYPERLOCAL_WEBHOOK_SECRET: "a".repeat(24),
});
const mock = registry.get("mock") as MockHyperlocalProvider;
const T0 = new Date("2026-01-01T00:00:00.000Z");
const signed = async () => {
  const [e] = await mock.track(
    { externalId: "mock_ext", bookedAt: T0, dropPincode: "302000" },
    new Date(T0.getTime() + 60_000),
  );
  return mock.signEvent(e!);
};
const dbReturning = (result: string) => {
  const calls: unknown[][] = [];
  const db: Db = {
    query: async (_s, p = []) => {
      calls.push(p);
      return { rows: [{ r: { result } }] };
    },
  };
  return { db, calls };
};

describe("applyWebhookBody", () => {
  it("verifies, parses and applies through apply_provider_event with the redacted payload", async () => {
    const { rawBody, headers } = await signed();
    const { db, calls } = dbReturning("applied");
    const out = await applyWebhookBody(db, registry, "mock", rawBody, headers);
    expect(out).toEqual({ kind: "applied", results: ["applied"] });
    expect(calls[0]![0]).toBe("mock");
    expect(calls[0]![3]).toBe("booked");
    expect(JSON.parse(String(calls[0]![6]))).not.toHaveProperty("rider_label");
  });
  it("a bad signature applies nothing and never touches the database", async () => {
    const { rawBody } = await signed();
    const { db, calls } = dbReturning("applied");
    expect(
      await applyWebhookBody(db, registry, "mock", rawBody, { "x-mock-signature": "a".repeat(64) }),
    ).toEqual({ kind: "unverified" });
    expect(calls).toHaveLength(0);
  });
  it("an unreadable but verified body is reported, not applied", async () => {
    const { db, calls } = dbReturning("applied");
    const body = "not json";
    const headers = {
      "x-mock-signature": (await import("../adapters/mock-provider.js")).signMockBody(
        "0123456789abcdef-secret",
        body,
      ),
    };
    expect((await applyWebhookBody(db, registry, "mock", body, headers)).kind).toBe("unreadable");
    expect(calls).toHaveLength(0);
  });
  it("an unknown provider is reported", async () => {
    const { db } = dbReturning("applied");
    expect(await applyWebhookBody(db, registry, "nope", "{}", {})).toEqual({
      kind: "unknown_provider",
    });
  });
  it("an event for a booking we do not know yet throws, so the message is read again", async () => {
    const { rawBody, headers } = await signed();
    const { db } = dbReturning("unknown_booking");
    await expect(applyWebhookBody(db, registry, "mock", rawBody, headers)).rejects.toBeInstanceOf(
      UnknownBookingError,
    );
  });
  it("a duplicate is a normal result, not an error", async () => {
    const { rawBody, headers } = await signed();
    const { db } = dbReturning("duplicate");
    expect(await applyWebhookBody(db, registry, "mock", rawBody, headers)).toEqual({
      kind: "applied",
      results: ["duplicate"],
    });
  });
});
