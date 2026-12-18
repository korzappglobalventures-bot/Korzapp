import { navIcons } from "@korza/ui";
import type { LinkProps } from "@tanstack/react-router";

export type NavIcon = (typeof navIcons)[keyof typeof navIcons];

export interface NavEntry {
  /** Key under `common.adminNav.items`. */
  key: string;
  to: NonNullable<LinkProps["to"]>;
  icon: NavIcon;
  /** Pending-count source, filled in by the shell (a queue size). */
  badgeKey?: "kyc" | "moderation" | "support";
}

export interface NavGroup {
  /** Key under `common.adminNav.navGroups`. */
  key: string;
  items: readonly NavEntry[];
}

/**
 * Every real admin screen, grouped. The Trust & Safety (`/trust`) and Content (`/content`) screens
 * are mock screens still waiting on client scope, so they are left out on purpose until they have
 * a real source; the routes still exist.
 */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    key: "overview",
    items: [
      { key: "dashboard", to: "/", icon: navIcons.dashboard },
      { key: "reports", to: "/reports", icon: navIcons.reports },
    ],
  },
  {
    key: "orders",
    items: [
      { key: "orders", to: "/orders", icon: navIcons.orders },
      { key: "returns", to: "/returns", icon: navIcons.orders },
      { key: "deliveryExceptions", to: "/delivery-exceptions", icon: navIcons.delivery },
    ],
  },
  {
    key: "sellers",
    items: [
      { key: "sellers", to: "/sellers", icon: navIcons.catalog },
      { key: "kyc", to: "/kyc", icon: navIcons.kyc, badgeKey: "kyc" },
      { key: "maker", to: "/maker-verifications", icon: navIcons.kyc },
      { key: "moderation", to: "/moderation", icon: navIcons.moderation, badgeKey: "moderation" },
      { key: "catalogGovernance", to: "/catalog-governance", icon: navIcons.catalog },
      { key: "catalogWaves", to: "/catalog-waves", icon: navIcons.catalog },
      { key: "brands", to: "/brands", icon: navIcons.catalog },
    ],
  },
  {
    key: "finance",
    items: [
      { key: "finance", to: "/finance", icon: navIcons.payments },
      { key: "fees", to: "/fees", icon: navIcons.payments },
      { key: "coupons", to: "/coupons", icon: navIcons.payments },
    ],
  },
  {
    key: "trust",
    items: [
      { key: "grievances", to: "/grievances", icon: navIcons.moderation },
      { key: "compliance", to: "/compliance", icon: navIcons.kyc },
      { key: "audit", to: "/audit", icon: navIcons.kyc },
      { key: "flags", to: "/flags", icon: navIcons.moderation },
    ],
  },
  {
    key: "people",
    items: [
      { key: "customers", to: "/customers", icon: navIcons.home },
      { key: "adminUsers", to: "/admin-users", icon: navIcons.home },
    ],
  },
  {
    key: "support",
    items: [
      { key: "support", to: "/support", icon: navIcons.support, badgeKey: "support" },
      { key: "reviews", to: "/reviews", icon: navIcons.reviews },
    ],
  },
  {
    key: "content",
    items: [
      { key: "cms", to: "/cms", icon: navIcons.cms },
      { key: "searchSynonyms", to: "/search-synonyms", icon: navIcons.cms },
      { key: "notifications", to: "/notifications", icon: navIcons.bell },
    ],
  },
];

/** `/` matches only itself; every other route also owns its detail pages (`/kyc/{id}`). */
export function isActivePath(pathname: string, to: string): boolean {
  return to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);
}
