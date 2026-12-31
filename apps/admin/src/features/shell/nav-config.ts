import { UserPlus, navIcons } from "@korza/ui";
import type { LinkProps } from "@tanstack/react-router";

export type NavIcon = (typeof navIcons)[keyof typeof navIcons];

export interface NavEntry {
  /** Key under `common.adminNav.items`. */
  key: string;
  to: NonNullable<LinkProps["to"]>;
  icon: NavIcon;
  /**
   * Permission keys, any one of which shows the item (the keys the desk's own RPCs check). Empty
   * means everyone who may enter the admin app. UX only: the server still authorises every call.
   */
  any: readonly string[];
  /** Pending-count source, filled in by the shell (a queue size). */
  badgeKey?: "kyc" | "moderation" | "support";
}

export interface NavGroup {
  /** Key under `common.adminNav.navGroups`. */
  key: string;
  items: readonly NavEntry[];
}

/**
 * Every real admin screen, grouped, each with the permission keys (any one) that open it.
 */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    key: "overview",
    items: [
      { key: "dashboard", to: "/", icon: navIcons.dashboard, any: [] },
      { key: "reports", to: "/reports", icon: navIcons.reports, any: ["reports.view"] },
    ],
  },
  {
    key: "orders",
    items: [
      { key: "orders", to: "/orders", icon: navIcons.orders, any: ["orders.view"] },
      {
        key: "returns",
        to: "/returns",
        icon: navIcons.returns,
        any: ["returns.view", "returns.manage"],
      },
      {
        key: "deliveryExceptions",
        to: "/delivery-exceptions",
        icon: navIcons.delivery,
        any: ["delivery.exceptions"],
      },
      {
        key: "cancellationFees",
        to: "/cancellation-fees",
        icon: navIcons.fees,
        any: ["orders.view"],
      },
      {
        key: "platformLists",
        to: "/platform-lists",
        icon: navIcons.fees,
        any: ["platform.lists.manage"],
      },
    ],
  },
  {
    key: "sellers",
    items: [
      { key: "sellers", to: "/sellers", icon: navIcons.sellers, any: ["sellers.view"] },
      {
        key: "addSeller",
        to: "/sellers/new",
        icon: UserPlus,
        any: ["sellers.onboard_assisted"],
      },
      {
        key: "fieldVisits",
        to: "/field-visits",
        icon: navIcons.sellers,
        any: ["sellers.field_visit"],
      },
      { key: "kyc", to: "/kyc", icon: navIcons.kyc, any: ["sellers.kyc.review"], badgeKey: "kyc" },
      {
        key: "maker",
        to: "/maker-verifications",
        icon: navIcons.maker,
        any: ["sellers.verify_maker"],
      },
      {
        key: "moderation",
        to: "/moderation",
        icon: navIcons.moderation,
        any: ["listings.moderate"],
        badgeKey: "moderation",
      },
      {
        key: "catalogGovernance",
        to: "/catalog-governance",
        icon: navIcons.governance,
        any: ["catalog.govern", "hsn.edit", "hsn.approve"],
      },
      {
        key: "catalogWaves",
        to: "/catalog-waves",
        icon: navIcons.waves,
        any: ["catalog.govern"],
      },
      { key: "brands", to: "/brands", icon: navIcons.brands, any: ["catalog.govern"] },
    ],
  },
  {
    key: "finance",
    items: [
      {
        key: "finance",
        to: "/finance",
        icon: navIcons.payments,
        any: ["settlement.prepare", "settlement.approve", "payments.linked_account.manage"],
      },
      { key: "fees", to: "/fees", icon: navIcons.fees, any: ["fees.edit", "fees.approve"] },
      {
        key: "coupons",
        to: "/coupons",
        icon: navIcons.coupons,
        any: ["coupons.manage", "coupons.approve"],
      },
      {
        key: "subscriptions",
        to: "/subscriptions",
        icon: navIcons.subscriptions,
        any: ["subscriptions.manage", "settlement.prepare", "settlement.approve"],
      },
    ],
  },
  {
    key: "trust",
    items: [
      { key: "trustCases", to: "/trust", icon: navIcons.trust, any: ["fraud.review"] },
      {
        key: "grievances",
        to: "/grievances",
        icon: navIcons.grievances,
        any: ["grievance.manage"],
      },
      {
        key: "compliance",
        to: "/compliance",
        icon: navIcons.compliance,
        any: ["compliance.view", "compliance.audit_manage"],
      },
      { key: "audit", to: "/audit", icon: navIcons.audit, any: ["audit.view"] },
      { key: "flags", to: "/flags", icon: navIcons.flags, any: ["flags.manage"] },
      { key: "config", to: "/config", icon: navIcons.flags, any: ["config.manage"] },
    ],
  },
  {
    key: "people",
    items: [
      { key: "customers", to: "/customers", icon: navIcons.customers, any: ["customers.view"] },
      { key: "adminUsers", to: "/admin-users", icon: navIcons.staff, any: ["admins.manage"] },
    ],
  },
  {
    key: "support",
    items: [
      {
        key: "support",
        to: "/support",
        icon: navIcons.support,
        any: ["tickets.manage"],
        badgeKey: "support",
      },
      { key: "reviews", to: "/reviews", icon: navIcons.reviews, any: ["listings.moderate"] },
    ],
  },
  {
    key: "content",
    items: [
      { key: "pages", to: "/content", icon: navIcons.pages, any: ["cms.edit"] },
      { key: "cms", to: "/cms", icon: navIcons.cms, any: ["cms.edit"] },
      {
        key: "searchSynonyms",
        to: "/search-synonyms",
        icon: navIcons.synonyms,
        any: ["search.synonyms.manage"],
      },
      {
        key: "notifications",
        to: "/notifications",
        icon: navIcons.bell,
        any: ["notifications.view"],
      },
    ],
  },
];

const ALL_TARGETS: readonly string[] = NAV_GROUPS.flatMap((g) =>
  g.items.map((i) => i.to as string),
);

/**
 * `/` matches only itself; every other route also owns its detail pages (`/kyc/{id}`), unless a longer nav target
 * owns the path itself (`/sellers/new` is "Add a seller", not the Sellers directory).
 */
export function isActivePath(pathname: string, to: string): boolean {
  if (to === "/") return pathname === "/";
  if (pathname !== to && !pathname.startsWith(`${to}/`)) return false;
  return !ALL_TARGETS.some(
    (other) =>
      other.length > to.length &&
      other.startsWith(`${to}/`) &&
      (pathname === other || pathname.startsWith(`${other}/`)),
  );
}
