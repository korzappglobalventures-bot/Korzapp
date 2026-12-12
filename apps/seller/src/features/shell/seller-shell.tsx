import { AppHeader, AppShell, navIcons, type BottomNavItem } from "@korza/ui";
import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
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
  const navItems: BottomNavItem[] = [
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
      key: "more",
      label: t("navMore"),
      icon: navIcons.more,
      href: "/more",
      // the More page and everything reached from it (settings/store, later Delivery settings, Payments)
      active: pathname === "/more" || pathname.startsWith("/settings/"),
    },
  ];

  return (
    <AppShell
      header={
        <AppHeader
          appName={t("brand")}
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
          to={item.key === "orders" ? "/orders" : item.key === "more" ? "/more" : "/"}
          className={className}
          aria-current={item.active ? "page" : undefined}
        >
          {content}
        </Link>
      )}
    >
      {children}
    </AppShell>
  );
}
