import { defineAxeTests } from "./helpers/axe";

// axe on the storefront pages that show catalogue data (dev demo seed), in English and Hindi at the
// 360 px phone width. Needs the dev database: playwright.cod.config.ts.
defineAxeTests([
  { name: "home", path: "/" },
  { name: "category", path: "/c/home-decor" },
  { name: "search results", path: "/search?q=diya" },
  // Known: the "In stock" / "Ready to ship" badges are --success on a 10% tint, 4.27:1 against the 4.5:1 AA
  // minimum. A brand colour, so it is the owner's call (docs/STOREFRONT-BACKLOG.md section 3 item 5).
  { name: "product", path: "/p/demo-brass-diya-set", known: ["color-contrast"] },
  { name: "shop", path: "/shop/demo-rangoli-home-studio" },
  { name: "cart", path: "/cart" },
]);
