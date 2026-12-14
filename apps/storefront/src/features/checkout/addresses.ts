import "server-only";
import { arr, bool, callRpc, optStr, rec, str } from "../../lib/rpc";
import type { AddressItem } from "./address-types";

/** The signed-in customer's saved addresses (default first). Never cached: personal data. */
export async function getMyAddresses(): Promise<AddressItem[]> {
  const o = rec(await callRpc("list_my_addresses"), "addresses");
  return arr(o["items"], "addresses.items").map((raw) => {
    const a = rec(raw, "address");
    return {
      addressId: str(a["address_id"], "address_id"),
      name: str(a["name"], "name"),
      phoneE164: str(a["phone_e164"], "phone_e164"),
      line1: str(a["line1"], "line1"),
      line2: optStr(a["line2"], "line2"),
      landmark: optStr(a["landmark"], "landmark"),
      city: str(a["city"], "city"),
      stateCode: str(a["state_code"], "state_code"),
      pincode: str(a["pincode"], "pincode"),
      isDefault: bool(a["is_default"], "is_default"),
      hasGeo: a["has_geo"] === true,
    };
  });
}
