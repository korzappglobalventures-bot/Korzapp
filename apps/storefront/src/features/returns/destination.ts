// Where the customer wants the money for a cash-on-delivery return (docs/RETURNS-COD-PLAN.md section 1, DBSCHEMA C-286). Pure helpers: no server-only
// imports, so the client form, the Server Action and the tests share them. The database repeats every rule; these checks only save a round trip.

export type DestinationState = "not_yet" | "needed" | "saved" | "closed";
export type DestinationKind = "upi" | "bank";

/** Where the refund of a cash return stands, in words the customer can read (api.get_return_refund_destination `refund`). */
export type CodRefundStage = "needs_destination" | "with_us" | "sent" | "could_not_pay";
export type CodRefundInfo = {
  stage: CodRefundStage;
  amountPaise: number | null;
  method: string | null;
  transferDate: string | null;
  utr: string | null;
};

export type RefundDestination =
  | { applies: false }
  | {
      applies: true;
      state: DestinationState;
      canSet: boolean;
      kind: DestinationKind | null;
      last4: string | null;
      ifsc: string | null;
      holderName: string | null;
      changesLeft: number;
      refund: CodRefundInfo | null;
    };

const STAGES: readonly string[] = ["needs_destination", "with_us", "sent", "could_not_pay"];
function parseRefundInfo(v: unknown): CodRefundInfo | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const st = o["stage"];
  if (typeof st !== "string" || !STAGES.includes(st)) return null;
  const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : null);
  const n = o["amount_paise"];
  return {
    stage: st as CodRefundStage,
    amountPaise: typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null,
    method: s("method"),
    transferDate: s("transfer_date"),
    utr: s("utr"),
  };
}

const STATES: readonly string[] = ["not_yet", "needed", "saved", "closed"];

/** Reads `api.get_return_refund_destination`. Anything unexpected becomes "does not apply", so a page never shows a form on a guess. */
export function parseDestination(v: unknown): RefundDestination {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return { applies: false };
  const o = v as Record<string, unknown>;
  if (o["applies"] !== true) return { applies: false };
  const st = o["state"];
  if (typeof st !== "string" || !STATES.includes(st)) return { applies: false };
  const kind = o["kind"] === "upi" || o["kind"] === "bank" ? o["kind"] : null;
  const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : null);
  const left = o["changes_left"];
  return {
    applies: true,
    state: st as DestinationState,
    canSet: o["can_set"] === true,
    kind,
    last4: s("last4"),
    ifsc: s("ifsc"),
    holderName: s("holder_name"),
    changesLeft: typeof left === "number" && Number.isSafeInteger(left) && left >= 0 ? left : 0,
    refund: parseRefundInfo(o["refund"]),
  };
}

export const UPI_RE = /^[a-z0-9._-]{2,64}@[a-z][a-z0-9]{1,31}$/;
export const ACCOUNT_RE = /^[0-9]{9,18}$/;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const NAME_MIN = 2;
export const NAME_MAX = 80;

export const normaliseUpi = (v: string) => v.trim().toLowerCase();
export const normaliseAccount = (v: string) => v.replace(/[\s-]/g, "");
export const normaliseIfsc = (v: string) => v.trim().toUpperCase();
export const normaliseName = (v: string) => v.trim().replace(/\s+/g, " ");

export type DestinationInput = {
  returnId: string;
  kind: DestinationKind;
  value: string;
  valueAgain: string;
  ifsc: string;
  holderName: string;
};

export type DestinationCheck =
  | { ok: true; value: string; ifsc: string | null; holderName: string | null }
  | {
      ok: false;
      code: "invalid_upi" | "invalid_account" | "mismatch" | "invalid_ifsc" | "invalid_name";
    };

/** The value must be typed twice, in the same form; a mismatch is the commonest typing mistake and the one that sends money to a stranger. */
export function checkDestination(
  i: Pick<DestinationInput, "kind" | "value" | "valueAgain" | "ifsc" | "holderName">,
): DestinationCheck {
  if (i.kind === "upi") {
    const a = normaliseUpi(i.value);
    if (!UPI_RE.test(a)) return { ok: false, code: "invalid_upi" };
    if (a !== normaliseUpi(i.valueAgain)) return { ok: false, code: "mismatch" };
    return { ok: true, value: a, ifsc: null, holderName: null };
  }
  const name = normaliseName(i.holderName);
  if (name.length < NAME_MIN || name.length > NAME_MAX) return { ok: false, code: "invalid_name" };
  const acc = normaliseAccount(i.value);
  if (!ACCOUNT_RE.test(acc)) return { ok: false, code: "invalid_account" };
  if (acc !== normaliseAccount(i.valueAgain)) return { ok: false, code: "mismatch" };
  const ifsc = normaliseIfsc(i.ifsc);
  if (!IFSC_RE.test(ifsc)) return { ok: false, code: "invalid_ifsc" };
  return { ok: true, value: acc, ifsc, holderName: name };
}

/** What may be shown of a saved destination: never more than the last four characters. */
export const maskedTail = (last4: string) => `••••${last4}`;

export const DESTINATION_ERRORS = [
  "invalid_upi",
  "invalid_account",
  "mismatch",
  "invalid_ifsc",
  "invalid_name",
  "invalid_input",
  "invalid_state",
  "not_found",
  "too_many_changes",
  "unavailable",
  "network",
] as const;

/** A code with no words of its own gets the generic message, so a new database error never breaks the form. */
export function destinationErrorKey(code: string): string {
  return (DESTINATION_ERRORS as readonly string[]).includes(code)
    ? `destination.errors.${code}`
    : "destination.errors.generic";
}

export type SaveDestinationResult = { status: "ok" } | { status: "error"; code: string };
