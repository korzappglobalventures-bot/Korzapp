/** Shapes of the customer returns RPCs (migration 0121). The server files parse the jsonb into these; the client never sees raw jsonb. */

export type ReasonKind = "fault" | "change_of_mind";
export type PhotosRule = "always" | "faults" | "never";
export type ReturnChoice = "pickup" | "dropoff";

/** A reason from the approved list (config `returns.reason_codes`); the API returns both languages. */
export type ReturnReason = { code: string; kind: ReasonKind; en: string; hi: string };

/** Why a line cannot be returned for one kind of reason (a stable code the screens translate). */
export type BlockCode = "not_delivered" | "non_returnable" | "no_window" | "window_closed";

export type EligibleLine = {
  orderItemId: string;
  title: string;
  qtyDelivered: number;
  qtyAvailable: number;
  windowEndsAt: string | null;
  /** null = this line may be returned for a change of mind. */
  blockedChangeOfMind: BlockCode | null;
  /** null = this line may be returned for a fault. */
  blockedFault: BlockCode | null;
};

export type EligibleShipment = {
  shipmentId: string;
  sellerName: string;
  deliveredAt: string | null;
  lines: EligibleLine[];
};

export type ReturnEligibility =
  | { enabled: false }
  | {
      enabled: true;
      reasons: ReturnReason[];
      photosRequired: PhotosRule;
      shipments: EligibleShipment[];
    };

export type ReturnListItem = {
  returnId: string;
  shortCode: string;
  status: string;
  createdAt: string;
  orderNo: string;
  sellerName: string;
  itemCount: number;
};
export type ReturnsPage = {
  items: ReturnListItem[];
  next: { at: string; id: string } | null;
};

export type ReturnLine = {
  orderItemId: string;
  title: string;
  qty: number;
  reasonCode: string;
  reasonKind: ReasonKind;
  reason: { en: string; hi: string } | null;
};
export type ReturnEvent = {
  at: string;
  status: string;
  by: "customer" | "seller" | "staff" | "system" | string;
  reason: string | null;
};
/** The collection / drop-off code the customer shows (api.get_my_return `pickup_code`); null once used or when no code applies. */
export type PickupCode = { code: string; attemptsLeft: number | null; lockedUntil: string | null };
export type RefundState = "none" | "initiated" | "pending" | "processed" | "failed" | "manual";
export type RefundInfo = {
  state: RefundState;
  amountPaise: number | null;
  dueAt: string | null;
  trigger: string | null;
  processedAt: string | null;
};
export type ReturnDetail = {
  returnId: string;
  shortCode: string;
  status: string;
  createdAt: string;
  orderId: string;
  orderNo: string;
  sellerName: string;
  customerChoice: ReturnChoice;
  pickupBy: string | null;
  customerNote: string | null;
  windowEndsAt: string | null;
  decisionReason: string | null;
  canCancel: boolean;
  lines: ReturnLine[];
  events: ReturnEvent[];
  photoCount: number;
  pickupCode: PickupCode | null;
  refund: RefundInfo;
};

/** The request a form sends to the Server Action (photos are already uploaded; only their names travel). */
export type ReturnRequestInput = {
  shipmentId: string;
  lines: { orderItemId: string; qty: number; reasonCode: string }[];
  choice: ReturnChoice;
  note: string;
  photos: string[];
  key: string;
};

export type RequestReturnResult =
  { status: "ok"; returnId: string } | { status: "error"; code: string };
export type CancelReturnResult = { status: "ok" } | { status: "error"; code: string };

/** The rider collecting a return from the customer (api.get_return_pickup, migration 0194). No fare, no partner id. */
export interface ReturnRider {
  status: "requested" | "booked" | "assigned" | "picked_up" | "delivered" | "cancelled" | "failed";
  riderLabel: string | null;
  trackingUrl: string | null;
}
