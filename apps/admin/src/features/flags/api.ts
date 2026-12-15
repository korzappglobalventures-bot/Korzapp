import { supabase } from "../../lib/supabase";
import {
  flagsListSchema,
  historySchema,
  sellerPickSchema,
  sellerSwitchListSchema,
  type FlagsList,
  type History,
  type SellerPick,
  type SellerSwitch,
  type SellerSwitchList,
} from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "version_conflict", "invalid_input", ...). */
export class FlagsApiError extends Error {}

type Failure = { message: string } | null;
const check = (error: Failure) => {
  if (error) throw new FlagsApiError(error.message);
};

export async function fetchFlags(): Promise<FlagsList> {
  const { data, error } = await supabase.schema("api").rpc("flags_list");
  check(error);
  return flagsListSchema.parse(data);
}

export async function setFlag(input: {
  key: string;
  enabled: boolean;
  expectedVersion: number;
  reason: string;
  payload?: { en: string; hi?: string } | null;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("flag_set", {
    p_key: input.key,
    p_enabled: input.enabled,
    p_expected_version: input.expectedVersion,
    p_reason: input.reason,
    p_payload: input.payload ?? null,
  });
  check(error);
}

export async function fetchHistory(key: string, after: number | null): Promise<History> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("flag_history", { p_key: key, p_limit: 10, p_after: after });
  check(error);
  return historySchema.parse(data);
}

export async function fetchSellerSwitches(sw: SellerSwitch): Promise<SellerSwitchList> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_switch_list", { p_switch: sw, p_limit: 100 });
  check(error);
  return sellerSwitchListSchema.parse(data);
}

export async function setSellerSwitch(input: {
  switch: SellerSwitch;
  sellerId: string;
  on: boolean;
  reason: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_switch_set", {
    p_switch: input.switch,
    p_seller_id: input.sellerId,
    p_on: input.on,
    p_reason: input.reason,
  });
  check(error);
}

export async function searchSellers(q: string): Promise<SellerPick> {
  const { data, error } = await supabase.schema("api").rpc("admin_sellers_list", {
    p_q: q,
    p_status: null,
    p_segment: null,
    p_sort: "name",
    p_limit: 8,
    p_after: null,
  });
  check(error);
  return sellerPickSchema.parse(data);
}
