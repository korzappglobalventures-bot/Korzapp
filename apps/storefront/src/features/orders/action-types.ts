/** State returned by the cancel-order Server Action to `useActionState`. `seq` makes each result distinct. */
export type CancelOrderState = { status: "idle" } | { status: "error"; code: string; seq: number };

/** State returned by the change-address Server Action to `useActionState`. */
export type ChangeAddressState =
  | { status: "idle" }
  | { status: "error"; code: string; seq: number }
  /** The new address costs an extra delivery charge: the customer must accept the exact amount (paise). */
  | { status: "confirm"; addressId: string; extraPaise: number; seq: number };

/** State returned by the courier-question Server Action to `useActionState`. */
export type CourierReplyState = { status: "idle" } | { status: "error"; code: string; seq: number };
