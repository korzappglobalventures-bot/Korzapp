import { useSellerAccess } from "./seller-role";

/**
 * True when the signed-in person is shop staff, not the owner: api.my_seller_access answers `is_owner` (migration 0273), the same
 * fact the server uses to allow the owner-only money actions (payout request, bank change, deposit refund: parties.finance_seller(.., owner only), 0073).
 * Used only to LABEL those actions instead of letting them fail on submit. false while it loads, on any error, for an older server
 * that does not send `is_owner`, and for a delivery agent (who sees no money screens): the server stays the authority and still refuses
 * a non-owner with "forbidden".
 */
export function useNotOwnerHint(): boolean {
  const q = useSellerAccess();
  return q.data?.is_owner === false && q.data.agent_only === false && q.data.seller_count > 0;
}
