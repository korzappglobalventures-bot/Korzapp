/** State returned by the cancel-order Server Action to `useActionState`. `seq` makes each result distinct. */
export type CancelOrderState = { status: "idle" } | { status: "error"; code: string; seq: number };
