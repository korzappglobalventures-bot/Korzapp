import "server-only";
import { arr, callRpc, num, optStr, RpcError, rec, str } from "../../lib/rpc";
import { snapshotTitle } from "../returns/title";

export type CreditNoteLine = { title: string; qty: number; refundPaise: number };
export type CreditNote = {
  number: string;
  reason: string;
  issuedAt: string;
  invoiceNumber: string;
  invoiceIssuedAt: string;
  sellerLegalName: string;
  sellerTaxId: string;
  placeOfSupplyState: string;
  billTo: { name: string; city: string; stateCode: string; pincode: string };
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
  lines: CreditNoteLine[];
};
export type ReturnCreditNote = {
  returnId: string;
  shortCode: string;
  orderNo: string;
  creditNote: CreditNote | null;
};

/** The credit note of one of the signed-in customer's returns (api.get_my_return_credit_note); null when the return is not theirs or unknown. */
export async function getReturnCreditNote(returnId: string): Promise<ReturnCreditNote | null> {
  let raw: unknown;
  try {
    raw = await callRpc("get_my_return_credit_note", { p_id: returnId });
  } catch (e) {
    if (e instanceof RpcError && e.code === "not_found") return null;
    throw e;
  }
  const o = rec(raw, "credit note");
  const c = o["credit_note"];
  let creditNote: CreditNote | null = null;
  if (c !== null && c !== undefined) {
    const n = rec(c, "credit_note");
    const b = rec(n["bill_to"] ?? {}, "bill_to");
    creditNote = {
      number: str(n["number"], "number"),
      reason: str(n["reason"], "reason"),
      issuedAt: str(n["issued_at"], "issued_at"),
      invoiceNumber: str(n["invoice_number"], "invoice_number"),
      invoiceIssuedAt: str(n["invoice_issued_at"], "invoice_issued_at"),
      sellerLegalName: optStr(n["seller_legal_name"], "seller_legal_name") ?? "",
      sellerTaxId: str(n["seller_tax_id"], "seller_tax_id"),
      placeOfSupplyState: str(n["place_of_supply_state"], "place_of_supply_state"),
      billTo: {
        name: optStr(b["name"], "name") ?? "",
        city: optStr(b["city"], "city") ?? "",
        stateCode: optStr(b["state_code"], "state_code") ?? "",
        pincode: optStr(b["pincode"], "pincode") ?? "",
      },
      taxablePaise: num(n["taxable_paise"], "taxable_paise"),
      taxPaise:
        num(n["cgst_paise"], "cgst_paise") +
        num(n["sgst_paise"], "sgst_paise") +
        num(n["igst_paise"], "igst_paise"),
      totalPaise: num(n["total_paise"], "total_paise"),
      lines: arr(n["lines"], "lines").map((x) => {
        const l = rec(x, "line");
        return {
          title: snapshotTitle(l["title"]),
          qty: num(l["qty"], "qty"),
          refundPaise: l["refund_paise"] == null ? 0 : num(l["refund_paise"], "refund_paise"),
        };
      }),
    };
  }
  return {
    returnId: str(o["return_id"], "return_id"),
    shortCode: str(o["short_code"], "short_code"),
    orderNo: str(o["order_no"], "order_no"),
    creditNote,
  };
}
