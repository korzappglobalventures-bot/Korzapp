"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  PINCODE_COOKIE,
  PINCODE_MAX_AGE_SECONDS,
  parsePincode,
  safeReturnTo,
  withPincodeError,
} from "./pincode";

// Remember or forget the visitor's pincode (a preference cookie; no account needed). The form posts here, so it works without
// JavaScript. A bad pincode never sets the cookie: the visitor comes back to the same search with an error flag.

export async function setPincodeAction(formData: FormData): Promise<void> {
  const back = safeReturnTo(formData.get("returnTo"));
  const pin = parsePincode(formData.get("pincode"));
  if (!pin) redirect(withPincodeError(back, true));
  (await cookies()).set(PINCODE_COOKIE, pin, {
    maxAge: PINCODE_MAX_AGE_SECONDS,
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
  redirect(withPincodeError(back, false));
}

export async function clearPincodeAction(formData: FormData): Promise<void> {
  const back = safeReturnTo(formData.get("returnTo"));
  (await cookies()).delete(PINCODE_COOKIE);
  redirect(withPincodeError(back, false));
}
