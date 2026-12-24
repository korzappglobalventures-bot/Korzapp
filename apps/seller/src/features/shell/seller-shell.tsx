import { AppHeader, AppShell, BrandMark, navIcons, type BottomNavItem } from "@korza/ui";
import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { RouteFocus } from "./route-focus";
import { useAgentOnly } from "../auth/seller-role";
import { NotificationBell } from "../notifications/notification-bell";
import { SignOutButton } from "../auth/sign-out-button";
import { LanguageToggle } from "./language-toggle";

/**
 * Signed-in frame of the seller app: header (name, language, sign-out) and the mobile bottom nav.
 * Only routes that exist are listed, and the bar stays hidden until there are at least two. Add
 * Orders, Catalog, Delivery, Payments and More here as their routes land (docs/DESIGN.md 2.2).
 */
const ORDERS_PATHS = ["/orders", "/invoices", "/labels"] as const;

export function SellerShell({
  children,
  bare = false,
}: {
  children: ReactNode;
  /**
   * For a signed-in person with no store yet ("Create your store", routes/_session): header with language and sign-out
   * only. Every tab and the notification bell need a seller and would only lead to "No seller account yet".
   */
  bare?: boolean;
}) {
  const t = useTranslations("common");
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // A delivery-agent-only user has no products, payments or earnings to open (the server refuses them): the tabs are not shown at all.
  const { agentOnly } = useAgentOnly();
  const allItems: BottomNavItem[] = [
    { key: "home", label: t("navHome"), icon: navIcons.home, href: "/", active: pathname === "/" },
    {
      key: "orders",
      label: t("navOrders"),
      icon: navIcons.orders,
      href: "/orders",
      // The list, a detail page, its invoice and its shipping label all count as Orders.
      active: ORDERS_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)),
    },
    {
      key: "deliveries",
      label: t("navDeliveries"),
      icon: navIcons.delivery,
      href: "/deliveries",
      // the drop list and one drop (wave 2, delivery mode); shown only to a delivery agent
      active: pathname === "/deliveries" || pathname.startsWith("/deliveries/"),
    },
    {
      key: "products",
      label: t("navProducts"),
      icon: navIcons.catalog,
      href: "/products",
      // the list, a product, the new-product form and the bulk upload
      active: pathname === "/products" || pathname.startsWith("/products/"),
    },
    {
      key: "payments",
      label: t("navPayments"),
      icon: navIcons.payments,
      href: "/payments",
      // the money screen; Earnings (an estimate view) stays under More
      active: pathname === "/payments",
    },
    {
      key: "more",
      label: t("navMore"),
      icon: navIcons.more,
      href: "/more",
      // The More page and everything reached from it (reviews, support, coupons, returns, notifications,
      // earnings, settings, onboarding): More is active whenever no other tab is.
      active: false,
    },
  ];
  const more = allItems.find((item) => item.key === "more");
  if (more) more.active = !allItems.some((item) => item.key !== "more" && item.active);
  const navItems = bare
    ? []
    : agentOnly
      ? allItems.filter((item) => item.key !== "products" && item.key !== "payments")
      : allItems.filter((item) => item.key !== "deliveries");

  return (
    <AppShell
      header={
        <AppHeader
          appName={<BrandMark name={t("brand")} />}
          appLabel={t("sellerApp")}
          actions={
            <>
              {bare ? null : <NotificationBell />}
              <LanguageToggle />
              <SignOutButton />
            </>
          }
        />
      }
      navItems={navItems}
      navLabel={t("navigation")}
      renderNavLink={({ item, className, children: content }) => (
        <Link
          to={
            item.key === "orders"
              ? "/orders"
              : item.key === "deliveries"
                ? "/deliveries"
                : item.key === "products"
                  ? "/products"
                  : item.key === "payments"
                    ? "/payments"
                    : item.key === "more"
                      ? "/more"
                      : "/"
          }
          className={className}
          aria-current={item.active ? "page" : undefined}
        >
          {content}
        </Link>
      )}
    >
      <RouteFocus />
      {children}
    </AppShell>
  );
}
