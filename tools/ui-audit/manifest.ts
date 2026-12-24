// What the UI audit captures: one entry per screen STATE. Each entry runs for every language and width of its app.
// Seller and admin states are drawn from the mocked backend fixtures already used by the accessibility suite
// (tests/e2e/helpers); the storefront reads hosted dev, read only. Extend this file screen by screen
// (INVENTORY.md part B); `id` must stay stable, because findings and before/after galleries are keyed by it.
import {
  adminBase,
  adminOrders,
  kycQueue,
  modQueue,
  opsTrend,
} from "../../tests/e2e/helpers/fixtures-admin-core";
import {
  earnings,
  orderItem,
  ordersPage,
  product,
  productsEmpty,
  sellerBase,
  trend,
} from "../../tests/e2e/helpers/fixtures-seller";
import type { MockFixture } from "../../tests/e2e/helpers/mock-backend";
import { PASS2 } from "./pass2/index";

export type App = "storefront" | "seller" | "admin";
export type Lang = "en" | "hi";

export interface Viewport {
  name: string;
  width: number;
  height: number;
}

export interface AuditEntry {
  /** Stable id: `<app>.<screen>.<state>`. */
  id: string;
  app: App;
  /** Path without the language prefix (the storefront adds `/hi` for Hindi). */
  path: string;
  /** What this state shows, for the report. */
  note: string;
  /** Seller and admin: mocked RPC answers. */
  fixtures?: Record<string, MockFixture>;
  aal?: "aal1" | "aal2";
  signedOut?: boolean;
  /** Storefront: open as the test customer (signed in by signin.setup.ts; read-only, nothing is submitted). */
  customer?: boolean;
  /**
   * Capture while a held request is still open (the loading skeleton), instead of waiting for the network to go
   * idle. Give the main read a `hold()` fixture (pass2/shared.ts), which never answers.
   */
  holdLoading?: boolean;
  /**
   * What to wait for before capturing, when the screen has no <main> landmark in this state (a sheet-only route, a
   * state drawn outside <main>). Default `main, [role='main']`. A screen that needs this has a landmark finding of its own.
   */
  ready?: string;
  /** Override the app's default languages or widths for this entry. */
  langs?: Lang[];
  viewports?: Viewport[];
}

export const VIEWPORTS: Record<App, Viewport[]> = {
  storefront: [
    { name: "phone", width: 360, height: 800 },
    { name: "tablet", width: 768, height: 1024 },
    { name: "laptop", width: 1280, height: 800 },
  ],
  seller: [
    { name: "phone", width: 360, height: 800 },
    { name: "tablet", width: 768, height: 1024 },
  ],
  admin: [
    { name: "laptop", width: 1280, height: 800 },
    { name: "tablet", width: 768, height: 1024 },
  ],
};

export const LANGS: Record<App, Lang[]> = {
  storefront: ["en", "hi"],
  seller: ["en", "hi"],
  admin: ["en"],
};

/** Smallest touch target per app (docs/DESIGN.md: 44 px, 48 px for the seller app). */
export const MIN_TARGET: Record<App, number> = { storefront: 44, seller: 48, admin: 44 };

// Storefront: real hosted-dev data, read only. Slugs below exist on hosted dev (checked 2026-12-23).
const sf = (
  id: string,
  path: string,
  note: string,
  extra: Partial<AuditEntry> = {},
): AuditEntry => ({
  id: `storefront.${id}`,
  app: "storefront",
  path,
  note,
  ...extra,
});
const ORDER_ID = "4a1e09f6-ca2e-4a79-a453-98cba30b5cb5"; // the test customer's courier order on hosted dev

const STOREFRONT: AuditEntry[] = [
  sf("home.default", "/", "Home page, signed out, live catalogue and CMS"),
  sf("home.signed-in", "/", "Home page as the test customer (recently viewed rail)", {
    customer: true,
  }),
  sf("search.results", "/search?q=diya", "Search with results"),
  sf("search.many", "/search?q=a", "Search with many results and paging"),
  sf("search.zero", "/search?q=zzqqxx", "Search with no result (help block)"),
  sf("search.sorted", "/search?q=a&sort=price_asc", "Search sorted by price"),
  sf("category.default", "/c/home-decor", "Category page"),
  sf("category.small", "/c/rider-walk-test", "Small category"),
  sf("category.unknown", "/c/no-such-category", "Unknown category (404)"),
  sf("product.default", "/p/demo-brass-diya-set", "Product page"),
  sf("product.customised", "/p/demo-personalised-name-plate", "Product with customisation fields"),
  sf("product.other", "/p/demo-sheesham-wood-elephant", "Product page, another shop"),
  sf("product.signed-in", "/p/demo-brass-diya-set", "Product page as the test customer", {
    customer: true,
  }),
  sf("product.unknown", "/p/no-such-product", "Unknown product (404)"),
  sf("shop.default", "/shop/demo-rangoli-home-studio", "Shop page"),
  sf("shop.other", "/shop/takeaway", "Another shop"),
  sf("cart.guest-empty", "/cart", "Cart, signed out, empty"),
  sf("cart.customer", "/cart", "Cart as the test customer", { customer: true }),
  sf(
    "checkout.customer",
    "/checkout",
    "Checkout as the test customer (view only, nothing placed)",
    { customer: true },
  ),
  sf("login.default", "/login", "Sign in"),
  sf("account.overview", "/account", "Account", { customer: true }),
  sf("account.addresses", "/account/addresses", "Addresses", { customer: true }),
  sf("account.wishlist", "/account/wishlist", "Wishlist", { customer: true }),
  sf("account.notifications", "/account/notifications", "Message settings", { customer: true }),
  sf("account.privacy", "/account/privacy", "Privacy centre", { customer: true }),
  sf("account.returns", "/account/returns", "Returns list", { customer: true }),
  sf("orders.list", "/orders", "Orders list", { customer: true }),
  sf("orders.detail", `/orders/${ORDER_ID}`, "Order detail (courier order)", { customer: true }),
  sf("orders.invoice", `/orders/${ORDER_ID}/invoice`, "Printable invoice", { customer: true }),
  sf("help.default", "/help", "Help centre"),
  sf("help.new", "/help/new", "Raise a ticket", { customer: true }),
  sf("grievance.form", "/grievance", "Grievance form"),
  sf("grievance.status", "/grievance/status", "Grievance status lookup"),
  sf("grievance.policy", "/grievance/policy", "Grievance policy"),
  sf("collection.unknown", "/collections/none", "Collection page, unknown id (404)"),
  sf("legal.terms", "/terms", "Terms"),
  sf("legal.privacy", "/privacy", "Privacy policy"),
  sf("legal.shipping", "/shipping", "Shipping policy"),
  sf("legal.returns", "/returns", "Return and refund policy"),
  sf("info.about", "/about", "About"),
  sf("info.contact", "/contact", "Contact"),
  sf("info.how-we-rank", "/how-we-rank", "How we rank"),
];

export const MANIFEST: AuditEntry[] = [
  ...STOREFRONT,
  {
    id: "seller.dashboard.with-data",
    app: "seller",
    path: "/",
    note: "Seller home with one order, one product, earnings and a sales trend",
    fixtures: {
      ...sellerBase,
      seller_orders: ordersPage([orderItem(1)]),
      seller_products: { ...productsEmpty, items: [product(1)], counts: { published: 1 } },
      seller_earnings: earnings,
      seller_sales_trend: trend,
    },
  },
  {
    id: "admin.dashboard.with-data",
    app: "admin",
    path: "/",
    note: "Admin home with KYC and moderation queues, three orders and an operations trend",
    aal: "aal2",
    fixtures: {
      ...adminBase,
      kyc_queue: kycQueue(2),
      moderation_queue: modQueue(2),
      admin_orders: adminOrders(3),
      admin_ops_trend: opsTrend,
    },
  },
  ...PASS2,
];
