// Shapes shared by the address server actions and the checkout UI (a "use server" file may only
// export async functions, so the types live here).

export type AddressItem = {
  addressId: string;
  name: string;
  phoneE164: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  stateCode: string;
  pincode: string;
  isDefault: boolean;
  /** A delivery spot is pinned on this address. The coordinates themselves never reach the browser. */
  hasGeo: boolean;
};

export const ADDRESS_FIELDS = [
  "name",
  "phone",
  "line1",
  "line2",
  "landmark",
  "city",
  "state",
  "pincode",
] as const;
export type AddressField = (typeof ADDRESS_FIELDS)[number];
/** Per-field failure kind: `required` (empty) or `invalid` (wrong shape / too long). */
export type FieldErrors = Partial<Record<AddressField, "required" | "invalid">>;

export type SaveAddressState =
  | { status: "idle" }
  | { status: "ok"; addressId: string; seq: number }
  | { status: "error"; seq: number; code: string; fieldErrors?: FieldErrors };

export type DeleteAddressState =
  | { status: "idle" }
  | { status: "ok"; seq: number }
  | { status: "error"; seq: number; code: string };
