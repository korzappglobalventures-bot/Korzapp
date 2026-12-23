// Build-time guard for the production deploy. next.config.ts calls assertProductionEnv() so a
// production build on Vercel stops when a public address is missing or still points at the
// developer's own machine, instead of shipping links to localhost (seen on the sitemap and the
// "Become a Seller" link). Pure functions so they can be unit tested.
//
// It checks only the Vercel production environment (VERCEL_ENV=production). Local builds, CI and
// preview deployments are left alone, so they keep the development fallbacks in env.ts and seo.ts.
// It runs at build time on purpose: throwing while a page renders would take every page down.

/** Public addresses that must be real in production. Names only, never values, go into messages. */
export const REQUIRED_PRODUCTION_ENV = ["SITE_URL", "SELLER_APP_URL"] as const;

const LOCAL_HOST = /(^|\/\/)(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i;

export function productionEnvProblems(env: Record<string, string | undefined>): string[] {
  if (env["VERCEL_ENV"] !== "production") return [];
  const problems: string[] = [];
  for (const name of REQUIRED_PRODUCTION_ENV) {
    const value = env[name]?.trim();
    if (!value) problems.push(`${name} is not set`);
    else if (LOCAL_HOST.test(value)) problems.push(`${name} points at localhost`);
  }
  return problems;
}

export function assertProductionEnv(env: Record<string, string | undefined>): void {
  const problems = productionEnvProblems(env);
  if (problems.length === 0) return;
  throw new Error(
    `Production build refused: ${problems.join("; ")}. Set them in the Vercel project (Production) ` +
      `and list them under "env" for the build task in turbo.json (see apps/storefront/.env.example).`,
  );
}
