# Korzapp brand assets (master copies)

Source: the client's logo, `korzapp-logo-source.pdf` (exported from their Word file). The SVG was rebuilt from the PDF's vector paths (rounded black square, white "K" and wordmark with a green `#00B050` outline); the glow is an SVG filter, so it is close to, not identical to, Word's glow.

| File | Use |
|---|---|
| `korzapp-logo.svg` | master, any size |
| `korzapp-logo-1024.png` | master raster, transparent corners |
| `korzapp-og-1200x630.png` | default share image |

Each app serves its own copies from `apps/<app>/public/` (Vite and Next need them there): `logo.png` (256 px, header), `logo.svg`, `favicon.ico`, `apple-touch-icon-180x180.png`, `pwa-*.png`, `maskable-icon-512x512.png` (full-bleed black, art inside the 62% safe zone), storefront `og-image.png`. If the logo changes, replace the masters here, regenerate those sizes and copy them to each app.
