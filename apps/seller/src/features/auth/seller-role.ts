import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "../../lib/supabase";

const accessSchema = z.object({
  seller_count: z.number(),
  agent_only: z.boolean(),
  /** Added by migration 0273: the caller owns at least one of their shops (the rule behind the owner-only money actions). */
  is_owner: z.boolean().optional(),
});

/** api.my_seller_access (migration 0102, is_owner 0273). A display hint only: every screen's data is still refused or filtered by the server. */
export async function fetchSellerAccess() {
  const { data, error } = await supabase.schema("api").rpc("my_seller_access");
  if (error) throw new Error(error.message);
  return accessSchema.parse(data);
}

/**
 * True when the signed-in person is only a delivery agent at their seller(s): the app then hides the screens the server refuses them (Payments, Products,
 * earnings, the money cards). false while it loads or if the answer cannot be read: the server is the authority, this only tidies the screen.
 */
export function useAgentOnly(): { agentOnly: boolean; ready: boolean } {
  const q = useSellerAccess();
  return { agentOnly: q.data?.agent_only === true, ready: !q.isPending };
}

/** The same cached answer for every screen that needs it (the sidebar, the money cards). */
export function useSellerAccess() {
  return useQuery({
    queryKey: ["seller-access"],
    queryFn: fetchSellerAccess,
    staleTime: 5 * 60_000,
    retry: false,
    // A failed answer is not asked again by every component that mounts: AgentGate renders nothing while the answer is pending, so a
    // refetch of an errored query would unmount the screens that ask for it, which would mount again and refetch, without end.
    retryOnMount: false,
  });
}
