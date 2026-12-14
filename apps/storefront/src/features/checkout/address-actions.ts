"use server";

// Address Server Actions (checkout section 1). Inputs are validated here BEFORE the RPC so every
// wrong field is reported at once; the database repeats the checks (api.save_address). Personal
// data is never logged. The client gets stable codes, never raw database text.
import { toNationalDigits } from "@korza/shared";
import { refresh } from "next/cache";
import { callRpc, rec, RpcError, str } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import {
  ADDRESS_FIELDS,
  type AddressField,
  type DeleteAddressState,
  type FieldErrors,
  type SaveAddressState,
} from "./address-types";
import { parsePin } from "./address-pin";
import { isStateCode } from "./india-states";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LEN = 120; // same bound as api.save_address
const seqNow = () => Date.now();

function text(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

async function signedIn(): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return !!data?.claims;
}

export async function saveAddress(
  _prev: SaveAddressState,
  formData: FormData,
): Promise<SaveAddressState> {
  const v = {
    name: text(formData, "name"),
    phone: toNationalDigits(text(formData, "phone")),
    line1: text(formData, "line1"),
    line2: text(formData, "line2"),
    landmark: text(formData, "landmark"),
    city: text(formData, "city"),
    state: text(formData, "state"),
    pincode: text(formData, "pincode"),
  } satisfies Record<AddressField, string>;

  const fieldErrors: FieldErrors = {};
  for (const f of ["name", "line1", "city"] as const) {
    if (v[f] === "") fieldErrors[f] = "required";
    else if (v[f].length > MAX_LEN) fieldErrors[f] = "invalid";
  }
  for (const f of ["line2", "landmark"] as const)
    if (v[f].length > MAX_LEN) fieldErrors[f] = "invalid";
  if (v.phone === "") fieldErrors.phone = "required";
  else if (!/^[6-9]\d{9}$/.test(v.phone)) fieldErrors.phone = "invalid";
  if (v.pincode === "") fieldErrors.pincode = "required";
  else if (!/^[1-9]\d{5}$/.test(v.pincode)) fieldErrors.pincode = "invalid";
  if (v.state === "") fieldErrors.state = "required";
  else if (!isStateCode(v.state)) fieldErrors.state = "invalid";
  if (Object.keys(fieldErrors).length > 0) {
    return { status: "error", code: "invalid_input", seq: seqNow(), fieldErrors };
  }

  // Edit: an existing address id. Create (no id) always becomes the default; on edit it follows the
  // checkbox (the RPC keeps the current default as default regardless).
  const rawId = formData.get("addressId");
  const editId = typeof rawId === "string" && rawId !== "" ? rawId : null;
  if (editId !== null && !UUID.test(editId))
    return { status: "error", code: "invalid_input", seq: seqNow() };
  const makeDefault = editId === null ? true : formData.get("makeDefault") === "on";

  // The optional delivery pin (browser location). Anything that does not validate is refused, never saved half-way.
  const pinLat = text(formData, "pinLat");
  const pinLng = text(formData, "pinLng");
  const pin =
    pinLat === "" && pinLng === "" ? null : parsePin(pinLat, pinLng, text(formData, "pinAcc"));
  if ((pinLat !== "" || pinLng !== "") && pin === null)
    return { status: "error", code: "invalid_input", seq: seqNow() };
  const clearPin = pin === null && formData.get("clearPin") === "1";

  if (!(await signedIn())) return { status: "error", code: "not_authenticated", seq: seqNow() };

  try {
    const res = rec(
      await callRpc("save_address", {
        p_name: v.name,
        p_phone_e164: `+91${v.phone}`,
        p_line1: v.line1,
        p_line2: v.line2 === "" ? null : v.line2,
        p_landmark: v.landmark === "" ? null : v.landmark,
        p_city: v.city,
        p_state_code: v.state,
        p_pincode: v.pincode,
        p_make_default: makeDefault,
        p_address_id: editId,
        p_lat: pin?.lat ?? null,
        p_lng: pin?.lng ?? null,
        p_geo_accuracy_m: pin?.accuracyM ?? null,
        p_clear_geo: clearPin,
      }),
      "save_address response",
    );
    const addressId = str(res["address_id"], "address_id");
    refresh(); // re-render the uncached address list
    return { status: "ok", addressId, seq: seqNow() };
  } catch (e) {
    if (!(e instanceof RpcError)) return { status: "error", code: "network", seq: seqNow() };
    const byCode: Record<string, AddressField> = {
      invalid_phone: "phone",
      invalid_pincode: "pincode",
      invalid_state: "state",
    };
    const detail = e.detail ?? "";
    const field: AddressField | undefined =
      byCode[e.code] ??
      (e.code === "invalid_input" && (ADDRESS_FIELDS as readonly string[]).includes(detail)
        ? (detail as AddressField)
        : undefined);
    if (field)
      return { status: "error", code: e.code, seq: seqNow(), fieldErrors: { [field]: "invalid" } };
    return { status: "error", code: e.code, seq: seqNow() };
  }
}

export async function deleteAddress(
  _prev: DeleteAddressState,
  formData: FormData,
): Promise<DeleteAddressState> {
  const id = formData.get("addressId");
  if (typeof id !== "string" || !UUID.test(id))
    return { status: "error", code: "invalid_input", seq: seqNow() };
  if (!(await signedIn())) return { status: "error", code: "not_authenticated", seq: seqNow() };
  try {
    await callRpc("delete_my_address", { p_address_id: id });
    refresh();
    return { status: "ok", seq: seqNow() };
  } catch (e) {
    return { status: "error", code: e instanceof RpcError ? e.code : "network", seq: seqNow() };
  }
}
