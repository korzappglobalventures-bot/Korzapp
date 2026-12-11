import "server-only";
import { cookies } from "next/headers";

// Guest cart token (DBSCHEMA 10, C-58). A random bearer token in an httpOnly cookie; the database keeps only its
// sha256 hash. It carries no personal data. It lives as long as the guest-cart retention (7 days, C-54) and is
// renewed on every add. Cookies can only be written from Server Actions and Route Handlers, never while rendering.

export const GUEST_COOKIE = "korza_guest";
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
// One constant for the cookie lifetime. It must equal the database retention `cart.guest_retention_days`
// (default 7 days, DBSCHEMA 10 and C-54, `[TBD]` owner): a cookie that outlives its purged cart only points at
// nothing, but a shorter one orphans a cart the visitor could still have. Change both together.
const GUEST_RETENTION_DAYS = 7;
const GUEST_COOKIE_MAX_AGE_SECONDS = GUEST_RETENTION_DAYS * 24 * 60 * 60;

/** The guest token of this browser, or null. Safe to call while rendering. */
export async function readGuestToken(): Promise<string | null> {
  const v = (await cookies()).get(GUEST_COOKIE)?.value;
  return v && TOKEN.test(v) ? v : null;
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Buffer.from(bytes).toString("base64url"); // 43 characters from [A-Za-z0-9_-]
}

/** Server Actions only: the existing token, or a fresh one set in the cookie. Renews the cookie lifetime. */
export async function ensureGuestToken(): Promise<string> {
  const store = await cookies();
  const token = (await readGuestToken()) ?? newToken();
  store.set(GUEST_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: GUEST_COOKIE_MAX_AGE_SECONDS,
  });
  return token;
}

/** Server Actions only: forget the token (after the cart was merged into an account). */
export async function clearGuestToken(): Promise<void> {
  (await cookies()).delete(GUEST_COOKIE);
}
