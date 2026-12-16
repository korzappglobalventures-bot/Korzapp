import "server-only";
import { cookies } from "next/headers";
import { getMyAddresses } from "../checkout/addresses";
import { createClient } from "../../lib/supabase/server";
import { PINCODE_COOKIE, parsePincode } from "./pincode";

export type KnownPincode = { pincode: string; source: "chosen" | "address" };

/**
 * The visitor's pincode: the one they chose (cookie), else the pincode of a signed-in customer's default address.
 * Never cached (it is the visitor's own). A failed address read just means "no pincode": search still works.
 */
export async function readPincode(): Promise<KnownPincode | null> {
  const chosen = parsePincode((await cookies()).get(PINCODE_COOKIE)?.value);
  if (chosen) return { pincode: chosen, source: "chosen" };
  try {
    const { data } = await (await createClient()).auth.getClaims();
    if (!data?.claims) return null;
    const addresses = await getMyAddresses();
    const a = addresses.find((x) => x.isDefault) ?? addresses[0];
    const pin = parsePincode(a?.pincode);
    return pin ? { pincode: pin, source: "address" } : null;
  } catch {
    return null;
  }
}
