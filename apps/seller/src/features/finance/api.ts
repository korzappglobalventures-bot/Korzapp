import { supabase } from "../../lib/supabase";
import {
  activitySchema,
  codSchema,
  depositSchema,
  linkedNoticeSchema,
  requestsSchema,
  statementSchema,
  summarySchema,
  type Activity,
  type CodAccount,
  type Deposit,
  type LinkedNotice,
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
/** Test system only: true when the database carries the dev marker, so the instant test payout button may show. Any failure means off. */
export async function fetchFlashEnabled(): Promise<boolean> {
  try {
    return (await call("dev_flash_enabled")) === true;
  } catch {
    return false;
  }
}
/** Test system only: ask for a payout and have it completed at once (no real transfer). */
export async function flashPayout(amountPaise: number, key: string): Promise<void> {
  await call("dev_flash_payout", { p_amount_paise: amountPaise, p_idempotency_key: key });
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

export async function fetchActivity(after: Activity["next"]): Promise<Activity> {
  return activitySchema.parse(
    await call("seller_finance_activity", { p_limit: FINANCE_PAGE_SIZE, p_after: after }),
  );
}

/** The plain account number goes to the encrypt Edge Function over TLS and never to the database; only ciphertext and the last four digits come back. */
async function encryptBankAccount(
  sellerId: string,
  value: string,
): Promise<{ enc: string; last4: string; key_id: string }> {
  const { data, error } = await supabase.functions.invoke("encrypt-kyc-field", {
    body: { seller_id: sellerId, field: "bank_account", value },
  });
  if (error) {
    let code = "network";
    try {
      const body = (await (error as { context?: Response }).context?.json()) as { error?: string };
      if (body?.error)
        code =
          body.error === "invalid_account_number"
            ? "invalid_input"
            : body.error === "not_editable"
              ? "invalid_state"
              : body.error;
    } catch {
      /* keep "network" */
    }
    throw new FinanceApiError(code);
  }
  const out = data as { enc?: string; last4?: string; key_id?: string };
  if (!out?.enc || !out.last4 || !out.key_id) throw new FinanceApiError("unknown");
  return { enc: out.enc, last4: out.last4, key_id: out.key_id };
}

/** A new account always starts PENDING: the verified one stays in force until finance checks the new one. */
export async function changeBankAccount(a: {
  sellerId: string;
  holder: string;
  ifsc: string;
  accountNumber: string;
  key: string;
}): Promise<void> {
  const c = await encryptBankAccount(a.sellerId, a.accountNumber);
  await call("seller_change_bank_account", {
    p_holder: a.holder,
    p_ifsc: a.ifsc,
    p_account_enc: c.enc,
    p_account_last4: c.last4,
    p_key_id: c.key_id,
    p_idempotency_key: a.key,
    p_seller_id: a.sellerId,
  });
}

export async function fetchLinkedNotice(): Promise<LinkedNotice> {
  return linkedNoticeSchema.parse(await call("seller_linked_account_notice"));
}
