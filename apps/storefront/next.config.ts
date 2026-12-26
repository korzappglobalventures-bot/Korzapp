import { createRequire } from "node:module";
import path from "node:path";
import type { NextConfig } from "next";
import { razorpayPayCsp } from "./src/features/checkout/razorpay-csp";
import { assertProductionEnv } from "./src/lib/production-env";

// A production deploy on Vercel stops here when SITE_URL or SELLER_APP_URL is missing or is a
// localhost address (src/lib/production-env.ts). Other builds are not affected.
assertProductionEnv(process.env);

// Precompiled messages (docs/05-system-design.md 8.2): what next-intl's `messages.precompile` does,
// set up by hand because its plugin also demands an i18n/request.ts, which this app avoids on
// purpose (see src/i18n/intl-provider.tsx). Two parts, both for the whole storefront build:
// 1. every message file in packages/i18n/locales goes through next-intl's catalog loader, which
//    compiles each ICU message at build time (a plain message stays a plain string; one with an
//    argument, plural or tag becomes a compact array, so read messages only through a translator);
// 2. use-intl's formatter is swapped for its format-only build, which has no ICU parser.
// The parser (about 10 KB gzip) leaves every page that translates in the browser. Tests (Vitest)
// use the raw files and the full formatter, so they still check the message text itself.
const nextIntlRequire = createRequire(createRequire(import.meta.url).resolve("next-intl/plugin"));
const formatOnly = path
  .relative(process.cwd(), nextIntlRequire.resolve("use-intl/format-message/format-only"))
  .replace(/\\/g, "/");

// docs/ARCHITECTURE.md 2.1: Next.js 16 App Router with Cache Components. Both flags are
// required together (partialPrefetching needs cacheComponents, or next dev/build throws).
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Workspace packages ship TypeScript source (no build step), so Next must compile them.
  transpilePackages: ["@korza/ui", "@korza/shared", "@korza/i18n"],
  turbopack: {
    resolveAlias: {
      "use-intl/format-message": formatOnly.startsWith(".") ? formatOnly : `./${formatOnly}`,
    },
    rules: {
      "*.json": {
        condition: { path: /packages\/i18n\/locales\/(en|hi)\/[^/]+\.json$/ },
        loaders: [
          {
            loader: "next-intl/extractor/catalogLoader",
            options: { messages: { format: "json", precompile: true } },
          },
        ],
        as: "*.js",
      },
    },
  },
  async headers() {
    // The worker must never be served from the HTTP cache, or a bad version could stick.
    return [
      // REPORT-ONLY: never blocks anything; the Razorpay origins in it are [UNVERIFIED] until a test-mode run shows a clean report.
      ...["/pay/:orderId", "/hi/pay/:orderId"].map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy-Report-Only", value: razorpayPayCsp() }],
      })),
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
  async rewrites() {
    // English is unprefixed (/login), Hindi is /hi/login. Both render from the single
    // app/[locale] segment; this maps the unprefixed URL onto locale "en" so the pages stay
    // statically prerendered (no cookie or header based locale). The proxy runs BEFORE this.
    return {
      beforeFiles: [
        { source: "/", destination: "/en" },
        { source: "/login", destination: "/en/login" },
        { source: "/account", destination: "/en/account" },
        { source: "/account/addresses", destination: "/en/account/addresses" },
        { source: "/account/privacy", destination: "/en/account/privacy" },
        { source: "/account/wishlist", destination: "/en/account/wishlist" },
        { source: "/account/returns", destination: "/en/account/returns" },
        { source: "/account/returns/:id", destination: "/en/account/returns/:id" },
        {
          source: "/account/returns/:id/credit-note",
          destination: "/en/account/returns/:id/credit-note",
        },
        { source: "/account/inbox", destination: "/en/account/inbox" },
        { source: "/account/notifications", destination: "/en/account/notifications" },
        { source: "/c/:slug", destination: "/en/c/:slug" },
        { source: "/p/:slug", destination: "/en/p/:slug" },
        { source: "/shop/:slug", destination: "/en/shop/:slug" },
        { source: "/search", destination: "/en/search" },
        { source: "/how-we-rank", destination: "/en/how-we-rank" },
        { source: "/cart", destination: "/en/cart" },
        { source: "/checkout", destination: "/en/checkout" },
        { source: "/orders", destination: "/en/orders" },
        { source: "/orders/:id", destination: "/en/orders/:id" },
        { source: "/orders/:id/invoice", destination: "/en/orders/:id/invoice" },
        { source: "/pay/:orderId", destination: "/en/pay/:orderId" },
        { source: "/terms", destination: "/en/terms" },
        { source: "/privacy", destination: "/en/privacy" },
        { source: "/returns", destination: "/en/returns" },
        { source: "/shipping", destination: "/en/shipping" },
        { source: "/about", destination: "/en/about" },
        { source: "/contact", destination: "/en/contact" },
        { source: "/grievance", destination: "/en/grievance" },
        { source: "/grievance/status", destination: "/en/grievance/status" },
        { source: "/grievance/policy", destination: "/en/grievance/policy" },
        { source: "/collections/:id", destination: "/en/collections/:id" },
        { source: "/help", destination: "/en/help" },
        { source: "/help/new", destination: "/en/help/new" },
        { source: "/help/tickets/:id", destination: "/en/help/tickets/:id" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
