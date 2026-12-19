import type { MetadataRoute } from "next";

// Served at /manifest.webmanifest. Colours are the DESIGN.md tokens in packages/ui globals.css
// converted to sRGB (a manifest cannot read CSS variables), the same values as the seller app:
//   background_color = --background oklch(0.985 0.004 90) = #FBFAF7
//   theme_color      = --primary    oklch(0.45 0.16 265)  = #284CAC
// Update both (and the viewport themeColor in the locale layout) if the palette changes.
// Icons are the client's Korzapp logo (masters in packages/ui/assets/brand). The product NAME above is still [TBD] (docs/PHASES.md section 15).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Korza",
    short_name: "Korza",
    description: "Local shops, delivered. Korza marketplace.",
    lang: "en",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#FBFAF7",
    theme_color: "#284CAC",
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
