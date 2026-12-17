// RAZORPAY-PLAN S4: linked-account (Route) webhooks. Fixtures are fake and in the [UNVERIFIED] shape (no sandbox event has been seen).
import { describe, expect, it } from "vitest";
import { WebhookParseError } from "./provider.js";
import { RazorpayProvider } from "./razorpay-provider.js";
import { FAKE_SECRET } from "./razorpay-fixtures.js";

const mk = () =>
  new RazorpayProvider({ keyId: "rzp_test_AAAAAA", keySecret: "s", webhookSecrets: [FAKE_SECRET] });
const H = { "x-razorpay-event-id": "evt_acc1" };
const productEvent = (event: string, extra: Record<string, unknown> = {}) => ({
  entity: "event",
  event,
  created_at: 1_790_000_000,
  payload: {
    product: {
      entity: {
        id: "prd_FAKE0000000001",
        account_id: "acc_FAKE0000000001",
        activation_status: "needs_clarification",
        requirements: [
          {
            field_reference: "kyc.pan",
            reason_code: "document_missing",
            resolution_url: "https://x",
            status: "required",
            description: "free text with 123456789012",
          },
        ],
        ...extra,
      },
    },
  },
});

describe("parseWebhook: linked accounts", () => {
  it.each([
    ["product.route.under_review", "under_review"],
    ["product.route.needs_clarification", "needs_clarification"],
    ["product.route.activated", "activated"],
    ["product.route.suspended", "suspended"],
    ["product.route.rejected", "rejected"],
    ["account.activated", "activated"],
  ] as const)("%s becomes an account event %s", (name, toState) => {
    const ev = mk().parseWebhook(JSON.stringify(productEvent(name)), H);
    expect(ev.kind).toBe("account");
    expect(ev.account).toMatchObject({ providerAccountId: "acc_FAKE0000000001", toState });
    expect(ev.account!.eventAt).toBe(new Date(1_790_000_000 * 1000).toISOString());
  });
  it("keeps requirement codes only: no url, no description, no free text anywhere in what is stored", () => {
    const ev = mk().parseWebhook(
      JSON.stringify(productEvent("product.route.needs_clarification")),
      H,
    );
    expect(ev.account!.requirements).toEqual([{ field: "kyc.pan", code: "document_missing" }]);
    const stored = JSON.stringify(ev.redactedPayload);
    expect(stored).not.toContain("https://x");
    expect(stored).not.toContain("free text");
    expect(stored).not.toContain("123456789012");
  });
  it("reads the account id of an account.* event from payload.account.entity", () => {
    const body = {
      event: "account.suspended",
      created_at: 1_790_000_000,
      payload: {
        account: { entity: { id: "acc_FAKE0000000009", email: "a@b.in", status: "suspended" } },
      },
    };
    const ev = mk().parseWebhook(JSON.stringify(body), H);
    expect(ev.account).toMatchObject({
      providerAccountId: "acc_FAKE0000000009",
      toState: "suspended",
    });
    expect(JSON.stringify(ev.redactedPayload)).not.toContain("a@b.in");
  });
  it("an event with no usable account id is unreadable (dead-lettered), not guessed", () => {
    const body = productEvent("product.route.activated", { account_id: "bad id!" });
    expect(() => mk().parseWebhook(JSON.stringify(body), H)).toThrow(WebhookParseError);
  });
  it("an unknown event name stays kind other (ignored)", () => {
    expect(
      mk().parseWebhook(JSON.stringify(productEvent("product.route.something_new")), H).kind,
    ).toBe("other");
  });
});
