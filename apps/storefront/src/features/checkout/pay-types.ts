/** State returned by the test-payment Server Action to `useActionState`. `seq` makes each result distinct. */
export type PayState =
  | { status: "idle" }
  /** The test payment was failed on purpose; the order stays pending and can be paid again. */
  | { status: "failed"; seq: number }
  | { status: "error"; code: string; seq: number };
