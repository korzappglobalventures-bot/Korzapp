import type { MetadataRoute } from "next";

// Served at /manifest.webmanifest. Colours are the DESIGN.md tokens in packages/ui globals.css
// converted to sRGB (a manifest cannot read CSS variables), the same values as the seller app:
//   background_color = --background oklch(1 0 0)          = #FFFFFF
//   theme_color      = --primary    oklch(0.52 0.10 195)  = #007A7B
// Update both (and the viewport themeColor in the locale layout) if the palette changes.
// Icons are the client's Korzapp logo (masters in packages/ui/assets/brand). The product name is Korzapp (confirmed by the owner, 2026-12-21).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Korzapp",
    short_name: "Korzapp",
    description: "Kota's shops, at your door.",
    lang: "en",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#FFFFFF",
    theme_color: "#007A7B",
    icons: [
      { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/maskable-icon-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
