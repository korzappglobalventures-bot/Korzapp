import { supabase } from "../../lib/supabase";
import {
  codSchema,
  depositSchema,
  requestsSchema,
  statementSchema,
  summarySchema,
  type CodAccount,
  type Deposit,
  type Requests,
  type Statement,
  type Summary,
} from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class FinanceApiError extends Error {}
export const FINANCE_PAGE_SIZE = 25;

async function call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new FinanceApiError(error.message);
  return data;
}

export async function fetchSummary(): Promise<Summary> {
  return summarySchema.parse(await call("seller_finance_summary"));
}
export async function fetchStatement(after: Statement["next"]): Promise<Statement> {
  return statementSchema.parse(
    await call("seller_statement", { p_limit: FINANCE_PAGE_SIZE, p_after: after }),
  );
}
export async function fetchRequests(after: Requests["next"]): Promise<Requests> {
  return requestsSchema.parse(
    await call("seller_settlement_requests", { p_limit: FINANCE_PAGE_SIZE, p_after: after }),
  );
}
export async function fetchCod(): Promise<CodAccount> {
  return codSchema.parse(await call("seller_cod_account"));
}
export async function fetchDeposit(): Promise<Deposit> {
  return depositSchema.parse(await call("seller_deposit"));
}

export async function requestSettlement(amountPaise: number, key: string): Promise<void> {
  await call("seller_request_settlement", {
    p_amount_paise: amountPaise,
    p_idempotency_key: key,
  });
}
export async function cancelSettlement(requestId: string): Promise<void> {
  await call("seller_cancel_settlement", { p_request_id: requestId });
}
export async function requestDepositRefund(
  amountPaise: number,
  reason: string,
  key: string,
): Promise<Deposit> {
  return depositSchema.parse(
    await call("seller_request_deposit_refund", {
      p_amount_paise: amountPaise,
      p_reason: reason,
      p_idempotency_key: key,
    }),
  );
}
