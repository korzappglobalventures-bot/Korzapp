import { supabase } from "../../lib/supabase";
import {
  foundCustomerSchema,
  trustCaseSchema,
  trustDetailSchema,
  trustPageSchema,
  type FoundCustomer,
  type TrustCase,
  type TrustCursor,
  type TrustDetail,
  type TrustPage,
} from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden", "case_exists"). */
export class TrustApiError extends Error {}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new TrustApiError(error.message);
  return data;
}

export async function fetchTrustCases(args: {
  status: string | null;
  type: string | null;
  after: TrustCursor | null;
}): Promise<TrustPage> {
  return trustPageSchema.parse(
    await call("trust_cases_list", {
      p_status: args.status,
      p_type: args.type,
      p_limit: 25,
      p_after: args.after,
    }),
  );
}

/** Opening a case writes one audit row (it shows the customer's name and the last digits of the phone). */
export async function fetchTrustCase(id: string): Promise<TrustDetail> {
  return trustDetailSchema.parse(await call("trust_case_detail", { p_id: id }));
}

export async function findCustomer(phone: string): Promise<FoundCustomer> {
  return foundCustomerSchema.parse(await call("trust_find_customer", { p_phone: phone }));
}

export async function openCase(args: {
  customerId: string;
  type: string;
  risk: string;
  note: string;
}): Promise<TrustCase> {
  return trustCaseSchema.parse(
    await call("trust_open_case", {
      p_customer_id: args.customerId,
      p_type: args.type,
      p_risk_level: args.risk,
      p_note: args.note,
    }),
  );
}

export type TrustAction =
  "flag" | "freeze_cod" | "lift_cod" | "suspend_reviews" | "lift_reviews" | "dismiss";

export async function actOnCase(args: {
  id: string;
  action: TrustAction;
  note: string;
  version: number;
}): Promise<TrustCase> {
  return trustCaseSchema.parse(
    await call("trust_act", {
      p_id: args.id,
      p_action: args.action,
      p_note: args.note,
      p_expected_version: args.version,
    }),
  );
}
