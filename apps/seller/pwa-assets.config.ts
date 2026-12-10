import { defineConfig, minimal2023Preset } from "@vite-pwa/assets-generator/config";

// Generates the PWA icons into public/ from one source image: `pnpm --filter @korza/seller
// generate:icons`. The generated PNGs are committed, so a normal build never needs this step.
// TODO([TBD] brand name and icons, docs/PHASES.md section 15): the source is a placeholder.
export default defineConfig({
  preset: minimal2023Preset,
  images: ["public/icon-source.svg"],
});
