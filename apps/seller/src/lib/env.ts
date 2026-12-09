// Vite inlines only VITE_* variables into the browser bundle. Fail loudly at startup, naming the
// missing variable, instead of failing later with an opaque Supabase error.
function required(name: string, value: string | undefined): string {
  if (!value)
    throw new Error(`Missing environment variable ${name} (see apps/seller/.env.example)`);
  return value;
}

export const env = {
  supabaseUrl: required("VITE_SUPABASE_URL", import.meta.env.VITE_SUPABASE_URL),
  supabasePublishableKey: required(
    "VITE_SUPABASE_PUBLISHABLE_KEY",
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  ),
};
