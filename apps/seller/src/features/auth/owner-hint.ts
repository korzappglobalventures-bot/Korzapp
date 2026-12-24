import { useStore } from "../store/hooks";

/**
 * True when the signed-in person is shop staff, not the owner, as far as the screen can tell: api.get_my_store answers
 * can_edit through api.has_seller_permission(store.settings), which holds for the owner (seller_staff grants are
 * [TBD, client] and unseeded, migration 0005). Used only to LABEL owner-only money actions (payout request, bank
 * change, deposit refund: parties.finance_seller(.., owner only), 0073) instead of letting them fail on submit.
 * false while it loads, on any error and for an agent (no store answer): the server stays the authority and still
 * refuses a non-owner with "forbidden". A cleaner source would be an is_owner flag on api.my_seller_access (class B).
 */
export function useNotOwnerHint(): boolean {
  const q = useStore();
  return q.data?.can_edit === false;
}
