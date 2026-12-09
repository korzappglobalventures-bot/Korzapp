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
