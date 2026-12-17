import { describe, expect, it, vi } from "vitest";
import { ProviderTransferError } from "./provider.js";
import { RazorpayProvider, classifyTransferError, mapTransfer } from "./razorpay-provider.js";
import { RazorpayApiError } from "./razorpay-http.js";
import { FAKE_SECRET } from "./razorpay-fixtures.js";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
function mk(f: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] =
    [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    return f(String(input), init);
  });
  const p = new RazorpayProvider({
    keyId: "rzp_test_AAAAAA",
    keySecret: "s",
    webhookSecrets: [FAKE_SECRET],
    fetch: fetchMock as unknown as typeof fetch,
  });
  return { p, calls };
}
const ent = (o: Record<string, unknown> = {}) => ({
  id: "trf_FAKE0000000001",
  status: "created",
  settlement_status: "on_hold",
  on_hold: true,
  amount: 45000,
  amount_reversed: 0,
  recipient: "acc_FAKE000000001",
  notes: { korza_transfer_id: "t1" },
  ...o,
});

describe("RazorpayProvider transfers", () => {
  it("mapTransfer reads defensively: missing fields are null or zero, never guessed", () => {
    expect(mapTransfer({ id: "trf_1", amount: 5 })).toMatchObject({
      onHold: null,
      settlementStatus: null,
      amountReversedPaise: 0,
      amountPaise: 5,
    });
    expect(mapTransfer({ amount: 5 })).toBeNull();
    expect(mapTransfer("x")).toBeNull();
  });
  it("setTransferHold PATCHes on_hold as a value", async () => {
    const s = mk(() => json(ent({ on_hold: false })));
    const t = await s.p.transfers.setTransferHold("trf_FAKE0000000001", false);
    expect(s.calls[0]).toMatchObject({ method: "PATCH", body: { on_hold: false } });
    expect(s.calls[0]!.url).toContain("/v1/transfers/trf_FAKE0000000001");
    expect(t.onHold).toBe(false);
  });
  it("reverseTransfer POSTs the amount; a balance refusal becomes insufficient_balance, a 5xx stays a plain error", async () => {
    const ok = mk(() => json({ id: "rvrs_1" }));
    expect(await ok.p.transfers.reverseTransfer("trf_1", 700)).toEqual({ paReversalId: "rvrs_1" });
    expect(ok.calls[0]).toMatchObject({ method: "POST", body: { amount: 700 } });
    expect(ok.calls[0]!.url).toContain("/v1/transfers/trf_1/reversals");

    const bal = mk(() =>
      json(
        {
          error: { code: "BAD_REQUEST_ERROR", description: "Insufficient balance in the account" },
        },
        400,
      ),
    );
    await expect(bal.p.transfers.reverseTransfer("trf_1", 700)).rejects.toMatchObject({
      kind: "insufficient_balance",
    });
    const down = mk(() => json({}, 503));
    await expect(down.p.transfers.reverseTransfer("trf_1", 700)).rejects.toBeInstanceOf(
      RazorpayApiError,
    );
  });
  it("createDirectTransfer sends the idempotency header and the hold flag", async () => {
    const s = mk(() => json(ent()));
    await s.p.transfers.createDirectTransfer({
      linkedAccountId: "acc_1",
      amountPaise: 100,
      wireKey: "tx" + "c".repeat(32),
      notes: { korza_transfer_id: "t1" },
      onHold: true,
    });
    expect(s.calls[0]!.headers["X-Transfer-Idempotency"]).toBe("tx" + "c".repeat(32));
    expect(s.calls[0]!.body).toMatchObject({
      account: "acc_1",
      amount: 100,
      currency: "INR",
      on_hold: true,
    });
  });
  it("fetchTransfer returns null for a 404; listPaymentTransfers maps the items", async () => {
    const gone = mk(() => json({ error: { code: "BAD_REQUEST_ERROR" } }, 404));
    expect(await gone.p.transfers.fetchTransfer("trf_x")).toBeNull();
    const list = mk(() => json({ items: [ent(), { nope: 1 }] }));
    expect(
      (await list.p.transfers.listPaymentTransfers("pay_1")).map((t) => t.paTransferId),
    ).toEqual(["trf_FAKE0000000001"]);
  });
  it("classifyTransferError: 401, 429 and 5xx are not classified", () => {
    for (const st of [401, 429, 500, 0])
      expect(
        classifyTransferError(new RazorpayApiError(st, null, null, null, null, null, null)),
      ).toBeNull();
    expect(
      classifyTransferError(new RazorpayApiError(400, "X", "no way", null, null, null, null)),
    ).toBeInstanceOf(ProviderTransferError);
  });
  it("a transfer webhook is parsed with ids only (poller stays the source of truth)", () => {
    const body = JSON.stringify({
      entity: "event",
      event: "transfer.processed",
      created_at: 1,
      payload: { transfer: { entity: ent({ on_hold: false, settlement_status: "pending" }) } },
    });
    const ev = mk(() => json({})).p.parseWebhook(body, { "x-razorpay-event-id": "evt_9" });
    expect(ev.kind).toBe("transfer");
    expect(ev.transfer).toMatchObject({
      providerTransferId: "trf_FAKE0000000001",
      korzaTransferId: "t1",
      onHold: false,
      settlementStatus: "pending",
    });
    expect(JSON.stringify(ev.redactedPayload)).not.toContain("acc_FAKE000000001");
  });
});
