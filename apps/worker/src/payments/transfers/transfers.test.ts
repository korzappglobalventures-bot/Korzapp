import { describe, expect, it, vi } from "vitest";
import {
  type PaymentProvider,
  type ProviderTransfer,
  type TransferOps,
  ProviderTransferError,
} from "../adapters/provider.js";
import { RazorpayApiError } from "../adapters/razorpay-http.js";
import {
  observePass,
  releaseOne,
  releasePass,
  reverseForRefund,
  runReversal,
} from "./transfers.js";

type Handler = (params: unknown[]) => unknown;
/** A fake database: every call is `select api.fn(...) as r`; the handler is chosen by function name and the calls are recorded in order. */
function fakeDb(handlers: Record<string, Handler | unknown>) {
  const calls: { fn: string; params: unknown[] }[] = [];
  return {
    calls,
    names: () => calls.map((c) => c.fn),
    db: {
      async query(sql: string, params: unknown[] = []) {
        const m = /api\.(\w+)/.exec(sql);
        const fn = m?.[1] ?? "?";
        calls.push({ fn, params });
        const h = handlers[fn];
        const out = typeof h === "function" ? (h as Handler)(params) : h;
        return { rows: [{ r: out ?? {} }] };
      },
    },
  };
}
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const T = (o: Partial<ProviderTransfer> = {}): ProviderTransfer => ({
  paTransferId: "trf_FAKE0000000001",
  status: "created",
  settlementStatus: "on_hold",
  onHold: true,
  amountPaise: 45000,
  amountReversedPaise: 0,
  recipient: "acc_FAKE000000001",
  recipientSettlementId: null,
  notes: { korza_transfer_id: "t1" },
  ...o,
});
function provider(ops: Partial<TransferOps>): PaymentProvider {
  return { name: "razorpay", transfers: ops as TransferOps } as unknown as PaymentProvider;
}
const REV = { reversalId: "rv1", paTransferId: "trf_FAKE0000000001", amountPaise: 10000 };

describe("runReversal", () => {
  it("fetch, send (records the amount before), POST, fetch again, confirm from the OBSERVED amount", async () => {
    const f = fakeDb({
      transfer_reversal_send: { send: true, amount_paise: 10000 },
      transfer_reversal_result: { status: "confirmed" },
    });
    const fetchTransfer = vi
      .fn()
      .mockResolvedValueOnce(T())
      .mockResolvedValueOnce(T({ amountReversedPaise: 10000 }));
    const reverseTransfer = vi.fn(async () => ({ paReversalId: "rvrs_1" }));
    const out = await runReversal(
      { db: f.db, provider: provider({ fetchTransfer, reverseTransfer }), log },
      REV,
    );
    expect(out).toBe("confirmed");
    expect(f.calls[0]).toEqual({ fn: "transfer_reversal_send", params: ["rv1", "0"] });
    expect(f.calls[1]!.params).toEqual(["rv1", "10000", "rvrs_1"]);
    expect(reverseTransfer).toHaveBeenCalledTimes(1);
    expect(reverseTransfer).toHaveBeenCalledWith("trf_FAKE0000000001", 10000);
  });

  it("the database says wait: no provider POST", async () => {
    const f = fakeDb({ transfer_reversal_send: { send: false, wait: true, reason: "recent" } });
    const reverseTransfer = vi.fn();
    const out = await runReversal(
      { db: f.db, provider: provider({ fetchTransfer: async () => T(), reverseTransfer }), log },
      REV,
    );
    expect(out).toBe("wait");
    expect(reverseTransfer).not.toHaveBeenCalled();
  });

  it("a lost confirmation is settled from the observed amount without a second POST", async () => {
    const f = fakeDb({
      transfer_reversal_send: { send: false, confirm: true },
      transfer_reversal_result: { status: "confirmed" },
    });
    const reverseTransfer = vi.fn();
    const out = await runReversal(
      {
        db: f.db,
        provider: provider({
          fetchTransfer: async () => T({ amountReversedPaise: 10000 }),
          reverseTransfer,
        }),
        log,
      },
      REV,
    );
    expect(out).toBe("confirmed");
    expect(reverseTransfer).not.toHaveBeenCalled();
    expect(f.calls[1]!.params).toEqual(["rv1", "10000"]);
  });

  it("a refusal (not enough balance) is recorded as impossible, never retried", async () => {
    const f = fakeDb({
      transfer_reversal_send: { send: true, amount_paise: 10000 },
      transfer_reversal_result: { status: "impossible" },
    });
    const reverseTransfer = vi.fn(async () => {
      throw new ProviderTransferError("insufficient_balance", "BAD_REQUEST_ERROR");
    });
    const out = await runReversal(
      { db: f.db, provider: provider({ fetchTransfer: async () => T(), reverseTransfer }), log },
      REV,
    );
    expect(out).toBe("impossible");
    expect(f.calls.at(-1)!.params).toEqual(["rv1", "BAD_REQUEST_ERROR"]);
    expect(reverseTransfer).toHaveBeenCalledTimes(1);
  });

  it("a timeout is an unknown outcome: recorded, the pass waits, nothing is called again", async () => {
    const f = fakeDb({ transfer_reversal_send: { send: true, amount_paise: 10000 } });
    const reverseTransfer = vi.fn(async () => {
      throw new RazorpayApiError(0, "NETWORK_ERROR", null, null, null, null, null);
    });
    const out = await runReversal(
      { db: f.db, provider: provider({ fetchTransfer: async () => T(), reverseTransfer }), log },
      REV,
    );
    expect(out).toBe("wait");
    expect(f.calls.at(-1)!.fn).toBe("transfer_reversal_result");
    expect(f.calls.at(-1)!.params[1]).toBe("NETWORK_ERROR");
    expect(reverseTransfer).toHaveBeenCalledTimes(1);
  });

  it("a transfer the provider does not know is not reversed and not sent: wait", async () => {
    const f = fakeDb({});
    const out = await runReversal(
      { db: f.db, provider: provider({ fetchTransfer: async () => null }), log },
      REV,
    );
    expect(out).toBe("wait");
    expect(f.calls).toHaveLength(0);
  });
});

describe("reverseForRefund", () => {
  it("no transfers support (mock or other): nothing to do", async () => {
    const f = fakeDb({});
    const p = { name: "mock" } as unknown as PaymentProvider;
    expect(await reverseForRefund({ db: f.db, provider: p, log }, "r1")).toBe("none");
    expect(f.calls).toHaveLength(0);
  });
  it("blocked (a transfer is not observed yet): the refund waits", async () => {
    const f = fakeDb({
      refund_reversal_prepare: { blocked: "transfer_not_observed", reversals: [] },
    });
    expect(await reverseForRefund({ db: f.db, provider: provider({}), log }, "r1")).toBe("wait");
  });
  it("nothing of the seller's to reverse: none", async () => {
    const f = fakeDb({ refund_reversal_prepare: { reversals: [] } });
    expect(await reverseForRefund({ db: f.db, provider: provider({}), log }, "r1")).toBe("none");
  });
  it("all reversals already final (confirmed or impossible): ready, no provider call", async () => {
    const f = fakeDb({
      refund_reversal_prepare: {
        reversals: [
          { reversal_id: "a", status: "confirmed", pa_transfer_id: "trf_1", amount_paise: 1 },
          { reversal_id: "b", status: "impossible", pa_transfer_id: "trf_2", amount_paise: 1 },
        ],
      },
    });
    const fetchTransfer = vi.fn();
    expect(
      await reverseForRefund({ db: f.db, provider: provider({ fetchTransfer }), log }, "r1"),
    ).toBe("ready");
    expect(fetchTransfer).not.toHaveBeenCalled();
  });
  it("one reversal in progress (waits) holds the refund; an error in one does not crash the pass", async () => {
    const f = fakeDb({
      refund_reversal_prepare: {
        reversals: [
          { reversal_id: "a", status: "planned", pa_transfer_id: "trf_1", amount_paise: 5 },
        ],
      },
    });
    const fetchTransfer = vi.fn(async () => {
      throw new Error("boom");
    });
    expect(
      await reverseForRefund({ db: f.db, provider: provider({ fetchTransfer }), log }, "r1"),
    ).toBe("wait");
  });
});

describe("releaseOne", () => {
  it("a skip from the database calls nothing at the provider", async () => {
    const f = fakeDb({ transfer_release_begin: { action: "skip", reason: "kill_switch" } });
    const setTransferHold = vi.fn();
    expect(await releaseOne({ db: f.db, provider: provider({ setTransferHold }), log }, "t1")).toBe(
      "skipped",
    );
    expect(setTransferHold).not.toHaveBeenCalled();
  });
  it("patch: lifts the hold once and records it", async () => {
    const f = fakeDb({
      transfer_release_begin: { action: "patch", resume: false, pa_transfer_id: "trf_1" },
    });
    const setTransferHold = vi.fn(async () => T({ onHold: false }));
    expect(await releaseOne({ db: f.db, provider: provider({ setTransferHold }), log }, "t1")).toBe(
      "released",
    );
    expect(setTransferHold).toHaveBeenCalledWith("trf_1", false);
    expect(f.names()).toEqual(["transfer_release_begin", "transfer_release_result"]);
    expect(f.calls[1]!.params).toEqual(["t1"]);
  });
  it("resume after a crash: if the provider already shows the hold lifted, no PATCH is sent", async () => {
    const f = fakeDb({
      transfer_release_begin: { action: "patch", resume: true, pa_transfer_id: "trf_1" },
    });
    const setTransferHold = vi.fn();
    const out = await releaseOne(
      {
        db: f.db,
        provider: provider({ fetchTransfer: async () => T({ onHold: false }), setTransferHold }),
        log,
      },
      "t1",
    );
    expect(out).toBe("released");
    expect(setTransferHold).not.toHaveBeenCalled();
  });
  it("a 4xx refusal is recorded as failed, a timeout as unknown; both leave the transfer for the next pass", async () => {
    for (const [err, outcome] of [
      [new RazorpayApiError(400, "BAD_REQUEST_ERROR", null, null, null, null, null), "failed"],
      [new RazorpayApiError(0, "NETWORK_ERROR", null, null, null, null, null), "unknown"],
    ] as const) {
      const f = fakeDb({
        transfer_release_begin: { action: "patch", resume: false, pa_transfer_id: "trf_1" },
      });
      const setTransferHold = vi.fn(async () => {
        throw err;
      });
      await expect(
        releaseOne({ db: f.db, provider: provider({ setTransferHold }), log }, "t1"),
      ).rejects.toBeDefined();
      expect(f.calls.at(-1)!.fn).toBe("transfer_release_result");
      expect(f.calls.at(-1)!.params[1]).toBe(outcome);
    }
  });
  it("top-up first: a direct transfer with the action's wire key, then the next pass releases", async () => {
    const f = fakeDb({
      transfer_release_begin: {
        action: "topup",
        amount_paise: 500,
        account: "acc_FAKE1",
        wire_key: "tr" + "a".repeat(32),
      },
    });
    const createDirectTransfer = vi.fn(async () => T({ paTransferId: "trf_TOP" }));
    const setTransferHold = vi.fn();
    expect(
      await releaseOne(
        { db: f.db, provider: provider({ createDirectTransfer, setTransferHold }), log },
        "t1",
      ),
    ).toBe("pending");
    expect(createDirectTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        linkedAccountId: "acc_FAKE1",
        amountPaise: 500,
        wireKey: "tr" + "a".repeat(32),
        onHold: false,
      }),
    );
    expect(setTransferHold).not.toHaveBeenCalled();
    expect(f.calls.at(-1)).toEqual({ fn: "transfer_topup_result", params: ["t1", "trf_TOP"] });
  });
  it("excess: reverse first, and the release itself waits for the next pass", async () => {
    const f = fakeDb({
      transfer_release_begin: {
        action: "reverse_first",
        reversal_id: "rv1",
        pa_transfer_id: "trf_1",
        amount_paise: 300,
      },
      transfer_reversal_send: { send: true, amount_paise: 300 },
      transfer_reversal_result: { status: "confirmed" },
    });
    const setTransferHold = vi.fn();
    const out = await releaseOne(
      {
        db: f.db,
        provider: provider({
          fetchTransfer: async () => T(),
          reverseTransfer: async () => ({ paReversalId: "x" }),
          setTransferHold,
        }),
        log,
      },
      "t1",
    );
    expect(out).toBe("reversed");
    expect(setTransferHold).not.toHaveBeenCalled();
  });
});

describe("releasePass", () => {
  it("one failing transfer does not stop the others", async () => {
    let n = 0;
    const f = fakeDb({
      transfer_release_candidates: [{ transfer_id: "a" }, { transfer_id: "b" }],
      transfer_release_begin: () => ({
        action: "patch",
        resume: false,
        pa_transfer_id: `trf_${++n}`,
      }),
    });
    const setTransferHold = vi
      .fn()
      .mockRejectedValueOnce(new RazorpayApiError(500, null, null, null, null, null, null))
      .mockResolvedValueOnce(T({ onHold: false }));
    const s = await releasePass({ db: f.db, provider: provider({ setTransferHold }), log });
    expect(s).toMatchObject({ checked: 2, released: 1, errors: 1 });
  });
});

describe("observePass", () => {
  it("learns a planned transfer from the payment by notes.korza_transfer_id, and mirrors known ones", async () => {
    const f = fakeDb({
      transfer_poll_list: [
        { transfer_id: "t1", state: "planned", pa_payment_id: "pay_1", pa_transfer_id: null },
        { transfer_id: "t2", state: "created_on_hold", pa_transfer_id: "trf_2" },
      ],
      transfer_reversal_list: [],
      transfer_restore_candidates: [],
    });
    const listPaymentTransfers = vi.fn(async () => [
      T({ paTransferId: "trf_1", notes: { korza_transfer_id: "t1" } }),
    ]);
    const fetchTransfer = vi.fn(async () => T({ paTransferId: "trf_2", onHold: true }));
    const s = await observePass({
      db: f.db,
      provider: provider({ listPaymentTransfers, fetchTransfer }),
      log,
    });
    expect(s).toMatchObject({ learned: 1, errors: 0 });
    const obs = f.calls.filter((c) => c.fn === "transfer_apply_observation");
    expect(obs.map((c) => c.params[0])).toEqual(["t1", "t2"]);
    expect(JSON.parse(String(obs[0]!.params[1]))).toMatchObject({
      pa_transfer_id: "trf_1",
      on_hold: true,
      amount: "45000",
    });
  });
  it("a transfer not yet visible at the provider is left for the next pass", async () => {
    const f = fakeDb({
      transfer_poll_list: [{ transfer_id: "t1", state: "planned", pa_payment_id: "pay_1" }],
      transfer_reversal_list: [],
      transfer_restore_candidates: [],
    });
    const s = await observePass({
      db: f.db,
      provider: provider({ listPaymentTransfers: async () => [] }),
      log,
    });
    expect(s.learned).toBe(0);
    expect(f.names()).not.toContain("transfer_apply_observation");
  });
  it("a confirmed reversal whose refund failed is restored once with a held direct transfer", async () => {
    const f = fakeDb({
      transfer_poll_list: [],
      transfer_reversal_list: [],
      transfer_restore_candidates: [{ reversal_id: "rv9" }],
      transfer_restore_begin: {
        state: "planned",
        transfer_id: "t9",
        account: "acc_1",
        amount_paise: 700,
        wire_key: "tx" + "b".repeat(32),
      },
    });
    const createDirectTransfer = vi.fn(async () => T({ paTransferId: "trf_R" }));
    const s = await observePass({ db: f.db, provider: provider({ createDirectTransfer }), log });
    expect(s.restored).toBe(1);
    expect(createDirectTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ onHold: true, amountPaise: 700 }),
    );
    expect(f.calls.at(-1)).toEqual({ fn: "transfer_restore_result", params: ["t9", "trf_R"] });
  });
});
