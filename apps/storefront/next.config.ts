import type { NextConfig } from "next";

// docs/ARCHITECTURE.md 2.1: Next.js 16 App Router with Cache Components. Both flags are
// required together (partialPrefetching needs cacheComponents, or next dev/build throws).
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
