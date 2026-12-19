// The two public Supabase values. Read through one function so a missing variable fails loudly
// with its NAME (never a value) instead of as a vague network error deep inside Auth.
// NEXT_PUBLIC_ values are inlined at build time, so each must be referenced literally.

export function supabaseEnv(): { url: string; publishableKey: string } {
  const url = process.env["NEXT_PUBLIC_SUPABASE_URL"];
  const publishableKey = process.env["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"];
  if (!url)
    throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set (see apps/storefront/.env.example)");
  if (!publishableKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set (see apps/storefront/.env.example)",
    );
  }
  return { url, publishableKey };
}

/** Dev default. Set SELLER_APP_URL to the seller app's real public origin before any production deploy (.env.example). */
const DEV_SELLER_APP_URL = "http://localhost:5174";

/** The seller app's public origin, no trailing slash. Not a secret. */
export function sellerAppUrl(): string {
  const raw = process.env["SELLER_APP_URL"]?.trim();
  return (raw || DEV_SELLER_APP_URL).replace(/\/+$/, "");
}

/** Where the "Become a Seller" link sends a visitor: the seller app's onboarding start screen. */
export function sellerOnboardingUrl(): string {
  return `${sellerAppUrl()}/onboarding`;
}

/**
 * Origins (the admin app) allowed to call /api/revalidate-home. Comma separated, in HOME_REVALIDATE_ORIGINS. Outside production the dev admin
 * address is allowed when the variable is not set; in production an unset variable allows no cross-origin caller.
 */
export function homeRevalidateOrigins(): string[] {
  const raw = process.env["HOME_REVALIDATE_ORIGINS"]?.trim();
  const list = raw
    ? raw.split(",")
    : process.env["NODE_ENV"] === "production"
      ? []
      : ["http://localhost:5175"];
  return list.map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean);
}
