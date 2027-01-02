// Vite inlines import.meta.env.VITE_* at build time, so each variable is read literally (no
// dynamic lookup). Only public values belong here: the publishable key is safe in the browser,
// the secret key is never exposed to this app.
function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing environment variable ${name} (see apps/admin/.env.example)`);
  return value;
}

export const env = {
  supabaseUrl: required("VITE_SUPABASE_URL", import.meta.env.VITE_SUPABASE_URL),
  supabasePublishableKey: required(
    "VITE_SUPABASE_PUBLISHABLE_KEY",
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  ),
  /** Optional: the storefront's address, so a saved banner or collection shows there at once (see features/cms/revalidate.ts). */
  /** Optional: the seller app's address, put in the invitation message of /sellers/new. Without it the message has no link. */
  sellerUrl: (import.meta.env.VITE_SELLER_URL as string | undefined) ?? "",
  /** DEV ONLY: "1" lets a number the Edge Function dev-otp-signin accepts sign in with the test code (DBSCHEMA C-216). Never set in production. */
  devOtp: import.meta.env.VITE_DEV_OTP === "1",
  storefrontUrl: (import.meta.env.VITE_STOREFRONT_URL as string | undefined) ?? "",
};
