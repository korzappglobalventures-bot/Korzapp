import { defineAxeTests } from "./helpers/axe";

// axe on the storefront pages that read no data, in English and Hindi at the 360 px phone width.
// They run in the default config against `next build && next start` (port 3101) with the fake
// Supabase env, so CI needs no database. The data pages are in a11y-catalog.spec.ts.
defineAxeTests([
  { name: "login", path: "/login" },
  { name: "terms", path: "/terms" },
  { name: "privacy", path: "/privacy" },
  { name: "returns", path: "/returns" },
  { name: "shipping", path: "/shipping" },
  { name: "about", path: "/about" },
  { name: "contact", path: "/contact" },
  { name: "how we rank", path: "/how-we-rank" },
  { name: "grievance", path: "/grievance" },
]);
