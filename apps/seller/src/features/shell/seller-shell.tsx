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
export function SellerShell({ children }: { children: ReactNode }) {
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
      // The list, a detail page and any later sub-route all count as Orders.
      active: pathname === "/orders" || pathname.startsWith("/orders/"),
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
      // the More page and what is reached from it that has no tab of its own
      active:
        pathname === "/more" ||
        pathname.startsWith("/settings/") ||
        pathname === "/earnings" ||
        pathname === "/notifications" ||
        pathname.startsWith("/onboarding"),
    },
  ];
  const navItems = agentOnly
    ? allItems.filter((item) => item.key !== "products" && item.key !== "payments")
    : allItems;

  return (
    <AppShell
      header={
        <AppHeader
          appName={<BrandMark name={t("brand")} />}
          appLabel={t("sellerApp")}
          actions={
            <>
              <NotificationBell />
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
