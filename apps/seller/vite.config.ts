import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { VitePWA } from "vite-plugin-pwa";

// Plugin order matters: tanstackRouter must come before react() or route generation and
// code-splitting fail silently (TanStack Router docs).
//
// PWA basics (docs/05-system-design.md section 8.5, strategy injectManifest): src/sw.ts precaches
// the app shell only. Delivery mode, the offline outbox, background sync and push are M3.
// Manifest colours are the DESIGN.md tokens in packages/ui/src/styles/globals.css converted to
// sRGB, because a manifest cannot read CSS variables:
//   background_color = --background oklch(0.985 0.004 90) = #FBFAF7
//   theme_color      = --primary    oklch(0.45 0.16 265)  = #284CAC
// Update both (and index.html's theme-color) if the palette changes.
// Icons are the client's Korzapp logo (masters in packages/ui/assets/brand). The product NAME is still [TBD] (docs/PHASES.md section 15).
export default defineConfig({
  plugins: [
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      // "prompt": a new worker waits until the user taps Reload in the update banner.
      registerType: "prompt",
      injectRegister: false,
      manifestFilename: "manifest.webmanifest",
      manifest: {
        name: "Korza Seller",
        description: "Korza seller panel",
        short_name: "Korza",
        lang: "en",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#FBFAF7",
        theme_color: "#284CAC",
        icons: [
          { src: "pwa-64x64.png", sizes: "64x64", type: "image/png" },
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
        // The worker itself and the manifest are not part of the shell it serves.
        globIgnores: ["sw.js", "manifest.webmanifest", "icon-source.svg"],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5174 },
  preview: { port: 4174 },
});
