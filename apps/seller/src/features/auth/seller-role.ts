import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "../../lib/supabase";

const accessSchema = z.object({ seller_count: z.number(), agent_only: z.boolean() });

/** api.my_seller_access (migration 0100). A display hint only: every screen's data is still refused or filtered by the server. */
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
  const q = useQuery({
    queryKey: ["seller-access"],
    queryFn: fetchSellerAccess,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return { agentOnly: q.data?.agent_only === true, ready: !q.isPending };
}
