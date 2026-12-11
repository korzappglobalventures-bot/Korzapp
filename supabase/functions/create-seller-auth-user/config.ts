// Environment contract for create-seller-auth-user. Fails CLOSED (500) on a missing setting; messages name the variable, never its value.
//   SUPABASE_URL                project URL (provided by the Edge runtime)
//   SUPABASE_ANON_KEY           public key, used only to ask the database AS THE CALLER whether they may onboard sellers
//   SUPABASE_SERVICE_ROLE_KEY   secret, used only to create the auth user through the GoTrue admin API. Never sent to a client.
//   ALLOWED_ORIGINS             comma-separated browser origins that may call the function (the admin/agent app)

export interface Config {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  allowedOrigins: string[];
}

export function loadConfig(env: Record<string, string | undefined>): Config | { error: string } {
  const supabaseUrl = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s]+$/.test(supabaseUrl))
    return { error: "SUPABASE_URL is missing or not a URL" };
  const anonKey = (env.SUPABASE_ANON_KEY ?? "").trim();
  if (!anonKey) return { error: "SUPABASE_ANON_KEY is missing" };
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!serviceRoleKey) return { error: "SUPABASE_SERVICE_ROLE_KEY is missing" };
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  if (allowedOrigins.some((o) => o === "*" || !/^https?:\/\/[^/\s]+$/.test(o))) {
    return { error: "ALLOWED_ORIGINS must list exact origins (no wildcard, no path)" };
  }
  return { supabaseUrl, anonKey, serviceRoleKey, allowedOrigins };
}
