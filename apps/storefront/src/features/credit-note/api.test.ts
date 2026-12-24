import { beforeEach, describe, expect, it, vi } from "vitest";

const callRpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("../../lib/rpc", async () => {
  class RpcError extends Error {
    constructor(
      readonly code: string,
      readonly detail: string | null = null,
    ) {
      super(code);
    }
  }
  const check = (ok: boolean) => {
    if (!ok) throw new Error("shape");
  };
  return {
    RpcError,
    ShapeError: Error,
    callRpc: (...a: unknown[]) => callRpc(...a),
    rec: (v: unknown) => {
      check(typeof v === "object" && v !== null && !Array.isArray(v));
      return v as Record<string, unknown>;
    },
    arr: (v: unknown) => {
      check(Array.isArray(v));
      return v as unknown[];
    },
    str: (v: unknown) => {
      check(typeof v === "string");
      return v as string;
    },
    num: (v: unknown) => {
      check(typeof v === "number");
      return v as number;
    },
    optStr: (v: unknown) => (v == null ? null : (v as string)),
  };
});

import { RpcError } from "../../lib/rpc";
import { getReturnCreditNote } from "./api";

const ID = "12240000-0000-7000-8000-000000000001";
const note = {
  number: "CN/2627/000001",
  reason: "return",
  fy: "2026-27",
  issued_at: "2026-12-24T10:00:00+00:00",
  invoice_number: "INV/2627/000009",
  invoice_issued_at: "2026-12-20T10:00:00+00:00",
  seller_legal_name: "Asha Crafts Pvt Ltd",
  seller_tax_id: "08AAAAA2241A1Z5",
  place_of_supply_state: "08",
  bill_to: { name: "C2", city: "Jaipur", state_code: "08", pincode: "302001" },
  taxable_paise: 40000,
  cgst_paise: 0,
  sgst_paise: 0,
  igst_paise: 0,
  round_off_paise: 0,
  total_paise: 40000,
  lines: [{ title: { en: "Brass lamp" }, qty: 1, refund_paise: 40000 }],
};

beforeEach(() => {
  callRpc.mockReset();
});

describe("getReturnCreditNote", () => {
  it("reads the credit note, the title snapshot object and the tax total", async () => {
    callRpc.mockResolvedValue({
      return_id: ID,
      short_code: "R12240000",
      order_no: "KZ-1",
      tax_mode: "placeholder_no_gst",
      credit_note: note,
    });
    const r = await getReturnCreditNote(ID);
    expect(callRpc).toHaveBeenCalledWith("get_my_return_credit_note", { p_id: ID });
    expect(r?.shortCode).toBe("R12240000");
    expect(r?.creditNote?.number).toBe("CN/2627/000001");
    expect(r?.creditNote?.taxPaise).toBe(0);
    expect(r?.creditNote?.lines).toEqual([{ title: "Brass lamp", qty: 1, refundPaise: 40000 }]);
  });
  it("gives a null credit note before a refund", async () => {
    callRpc.mockResolvedValue({
      return_id: ID,
      short_code: "R1",
      order_no: "KZ-1",
      credit_note: null,
    });
    expect((await getReturnCreditNote(ID))?.creditNote).toBeNull();
  });
  it("gives null for a return that is not the person's", async () => {
    callRpc.mockRejectedValue(new RpcError("not_found"));
    expect(await getReturnCreditNote(ID)).toBeNull();
  });
  it("lets any other failure through", async () => {
    callRpc.mockRejectedValue(new RpcError("boom"));
    await expect(getReturnCreditNote(ID)).rejects.toThrow("boom");
  });
});
