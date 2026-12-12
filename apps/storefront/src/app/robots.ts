import type { MetadataRoute } from "next";
import { absoluteUrl } from "../lib/seo";

// Served at /robots.txt. Private and per-visitor routes are kept out of crawls (they also carry
// noindex, or redirect signed-out visitors to /login); the Hindi mirror is /hi/...
const PRIVATE = ["/account", "/cart", "/checkout", "/orders", "/pay", "/login", "/search"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: PRIVATE.flatMap((p) => [p, `/hi${p}`]),
      },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
