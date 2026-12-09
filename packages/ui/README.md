# packages/ui

shadcn/ui + Tailwind v4 tokens, statusMap, product components.

Source of truth for tokens: `src/styles/globals.css` (semantic tokens only). One `statusMap` for every status chip. Each package that owns components has its own `components.json`, and Tailwind `@source` must register `packages/ui` or classes silently disappear. See `docs/DESIGN.md`.
