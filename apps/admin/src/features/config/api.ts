import { supabase } from "../../lib/supabase";
import {
  configListSchema,
  historySchema,
  keysSchema,
  proposalsSchema,
  type History,
  type KeyInfo,
  type RowStatus,
} from "./schema";

export class ConfigApiError extends Error {}

type Failure = { message: string } | null;
const check = (error: Failure) => {
  if (error) throw new ConfigApiError(error.message);
};
const api = () => supabase.schema("api");

export async function fetchKeys(): Promise<KeyInfo[]> {
  const { data, error } = await api().rpc("admin_config_keys");
  check(error);
  return keysSchema.parse(data);
}

export async function fetchList(input: {
  search: string;
  status: RowStatus | null;
  after: number | null;
}) {
  const { data, error } = await api().rpc("admin_config_list", {
    p_search: input.search.trim() === "" ? null : input.search.trim(),
    p_status: input.status,
    p_limit: 50,
    p_after: input.after,
  });
  check(error);
  return configListSchema.parse(data);
}

export async function fetchProposals(state: "pending" | "decided") {
  const { data, error } = await api().rpc("admin_config_proposals", {
    p_state: state,
    p_limit: 50,
  });
  check(error);
  return proposalsSchema.parse(data);
}

export async function fetchHistory(key: string): Promise<History> {
  const { data, error } = await api().rpc("admin_config_history", { p_key: key });
  check(error);
  return historySchema.parse(data);
}

export async function propose(input: {
  key: string;
  action: "set" | "end";
  value: unknown;
  reason: string;
}): Promise<void> {
  const { error } = await api().rpc("admin_config_propose", {
    p_key: input.key,
    p_action: input.action,
    p_value: input.action === "set" ? input.value : null,
    p_reason: input.reason,
  });
  check(error);
}

export async function decide(input: {
  id: number;
  approve: boolean;
  reason: string | null;
}): Promise<void> {
  const { error } = await api().rpc("admin_config_decide", {
    p_id: input.id,
    p_approve: input.approve,
    p_reason: input.reason,
  });
  check(error);
}

export async function withdraw(id: number): Promise<void> {
  const { error } = await api().rpc("admin_config_withdraw", { p_id: id });
  check(error);
}
