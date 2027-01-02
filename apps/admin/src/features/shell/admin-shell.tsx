import { maskIndianMobile } from "@korza/shared";
import {
  AppHeader,
  AppShell,
  BrandMark,
  Menu,
  Sheet,
  SheetContent,
  SheetTitle,
  ShieldCheck,
  navIcons,
  type BottomNavItem,
} from "@korza/ui";
import { Link, useRouterState } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { GroupedNav, badgeText, type NavBadge, type NavBadges } from "./grouped-nav";
import { isActivePath } from "./nav-config";
import { useNavGroups } from "./use-nav-access";
import { RouteFocus } from "./route-focus";
import { ThemeSwitch, usePanelTheme } from "./theme";
import { useSession } from "../auth/session";
import { SignOutButton } from "../auth/sign-out-button";
import { useKycQueue } from "../kyc/hooks";
import { useModerationQueue } from "../moderation/hooks";
import { useSupportQueue } from "../support/hooks";

/** The _authed layout only renders once the TOTP step (AAL2) has passed, so this is always true here. */
function TwoFaChip() {
  const t = useTranslations("adminDashboard");
  const { session } = useSession();
  return (
    <span className="flex items-center gap-2 px-2 text-sm text-muted-foreground">
      <span className="flex items-center gap-1 text-success">
        <ShieldCheck aria-hidden="true" className="size-4" />
        {t("twoFaVerified")}
      </span>
      <span className="hidden tabular-nums sm:inline">
        {maskIndianMobile(session?.user.phone ?? "")}
      </span>
    </span>
  );
}

/** Signed-in frame of the admin app: header, grouped sidebar, mobile menu and sign-out. */
export function AdminShell({ children }: { children: ReactNode }) {
  const t = useTranslations("common");
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = usePanelTheme();
  const groups = useNavGroups();
  // Badge queries run only for desks this person can open, so a role never makes calls it would be refused.
  const shownKeys = new Set(groups.flatMap((g) => g.items.map((i) => i.key)));
  const kycQ = useKycQueue("kyc_pending", { enabled: shownKeys.has("kyc") });
  const moderationQ = useModerationQueue({ enabled: shownKeys.has("moderation") });
  const supportQ = useSupportQueue(null, "unassigned", null, "newest", {
    enabled: shownKeys.has("support"),
  });
  // KYC and support return pages without a total: count what is loaded and add "+" when more pages exist.
  const pagesBadge = (q: typeof kycQ | typeof supportQ): NavBadge | undefined => {
    const pages = q.data?.pages;
    if (!pages) return undefined;
    const count = pages.reduce((n, p) => n + p.items.length, 0);
    return count > 0 ? { count, more: q.hasNextPage } : undefined;
  };
  const kycBadge = shownKeys.has("kyc") ? pagesBadge(kycQ) : undefined;
  const supportBadge = shownKeys.has("support") ? pagesBadge(supportQ) : undefined;
  const moderationTotal = shownKeys.has("moderation")
    ? moderationQ.data?.pages[0]?.total
    : undefined;
  const badges: NavBadges = {
    ...(kycBadge ? { kyc: kycBadge } : {}),
    ...(moderationTotal ? { moderation: { count: moderationTotal } } : {}),
    ...(supportBadge ? { support: supportBadge } : {}),
  };

  // Small screens: four everyday links and a Menu button that opens the full grouped list.
  const allBottomItems: BottomNavItem[] = [
    {
      key: "dashboard",
      label: t("navDashboard"),
      icon: navIcons.dashboard,
      href: "/",
      active: pathname === "/",
    },
    {
      key: "orders",
      label: t("navOrders"),
      icon: navIcons.orders,
      href: "/orders",
      active: isActivePath(pathname, "/orders"),
    },
    {
      key: "support",
      label: t("navSupport"),
      icon: navIcons.support,
      href: "/support",
      active: isActivePath(pathname, "/support"),
      ...(supportBadge ? { badge: badgeText(supportBadge) } : {}),
    },
    {
      key: "kyc",
      label: t("navKyc"),
      icon: navIcons.kyc,
      href: "/kyc",
      active: isActivePath(pathname, "/kyc"),
      ...(kycBadge ? { badge: badgeText(kycBadge) } : {}),
    },
    {
      key: "menu",
      label: t("adminNav.menu"),
      icon: Menu,
      href: "#",
    },
  ];

  // The bottom bar follows the same permissions as the sidebar: a link shows only if the sidebar does.
  const shown = new Set(groups.flatMap((g) => g.items.map((i) => i.to as string)));
  const bottomItems = allBottomItems.filter(
    (item) => item.href === "/" || item.href === "#" || shown.has(item.href),
  );

  const sidebar = (
    <nav
      aria-label={t("navigation")}
      className="hidden w-64 shrink-0 overflow-y-auto border-r border-border bg-background p-3 md:sticky md:top-14 md:block md:h-[calc(100dvh-3.5rem)] md:self-start"
    >
      <GroupedNav groups={groups} pathname={pathname} badges={badges} />
    </nav>
  );

  return (
    <AppShell
      header={
        <AppHeader
          appName={<BrandMark name={t("brand")} />}
          appLabel={t("adminApp")}
          actions={
            <>
              <TwoFaChip />
              <ThemeSwitch theme={theme} onChange={setTheme} />
              <SignOutButton />
            </>
          }
        />
      }
      navItems={bottomItems}
      navLabel={t("navigation")}
      sidebar={sidebar}
      renderNavLink={({ item, className, children: content }) =>
        item.key === "menu" ? (
          <button type="button" className={className} onClick={() => setMenuOpen(true)}>
            {content}
          </button>
        ) : (
          <Link
            to={item.href as "/"}
            className={className}
            aria-current={item.active ? "page" : undefined}
          >
            {content}
          </Link>
        )
      }
    >
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent
          side="left"
          closeLabel={t("adminNav.closeMenu")}
          className="w-72 max-w-[85vw]"
        >
          <SheetTitle>{t("navigation")}</SheetTitle>
          <GroupedNav
            groups={groups}
            pathname={pathname}
            badges={badges}
            onNavigate={() => setMenuOpen(false)}
          />
        </SheetContent>
      </Sheet>
      <RouteFocus />
      {children}
    </AppShell>
  );
}
