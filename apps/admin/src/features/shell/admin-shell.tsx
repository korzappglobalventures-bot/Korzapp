import { maskIndianMobile } from "@korza/shared";
import { AppHeader, AppShell, ShieldCheck, navIcons, type BottomNavItem } from "@korza/ui";
import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { RouteFocus } from "./route-focus";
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

/** Signed-in frame of the admin app: header, sidebar/bottom nav and sign-out. English only. */
export function AdminShell({ children }: { children: ReactNode }) {
  const t = useTranslations("common");
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const kycCount = useKycQueue("kyc_pending").data?.pages[0]?.items.length;
  const moderationCount = useModerationQueue().data?.pages[0]?.total;
  const supportCount = useSupportQueue(null, "unassigned").data?.pages[0]?.items.length;
  const navItems: BottomNavItem[] = [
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
      active: pathname === "/orders",
    },
    {
      key: "kyc",
      label: t("navKyc"),
      icon: navIcons.kyc,
      href: "/kyc",
      active: pathname === "/kyc" || pathname.startsWith("/kyc/"),
      ...(kycCount ? { badge: kycCount } : {}),
    },
    {
      key: "maker",
      label: t("navMaker"),
      icon: navIcons.kyc,
      href: "/maker-verifications",
      active: pathname === "/maker-verifications" || pathname.startsWith("/maker-verifications/"),
    },
    {
      key: "moderation",
      label: t("navModeration"),
      icon: navIcons.moderation,
      href: "/moderation",
      active: pathname === "/moderation" || pathname.startsWith("/moderation/"),
      ...(moderationCount ? { badge: moderationCount } : {}),
    },
    {
      key: "finance",
      label: t("navFinance"),
      icon: navIcons.payments,
      href: "/finance",
      active: pathname === "/finance",
    },
    {
      key: "support",
      label: t("navSupport"),
      icon: navIcons.support,
      href: "/support",
      active: pathname === "/support" || pathname.startsWith("/support/"),
      ...(supportCount ? { badge: supportCount } : {}),
    },
    {
      key: "reviews",
      label: t("navReviews"),
      icon: navIcons.reviews,
      href: "/reviews",
      active: pathname === "/reviews",
    },
    {
      key: "cms",
      label: t("navCms"),
      icon: navIcons.cms,
      href: "/cms",
      active: pathname === "/cms",
    },
  ];

  return (
    <AppShell
      header={
        <AppHeader
          appName={t("brand")}
          appLabel={t("adminApp")}
          actions={
            <>
              <TwoFaChip />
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
              : item.key === "kyc"
                ? "/kyc"
                : item.key === "maker"
                  ? "/maker-verifications"
                  : item.key === "moderation"
                    ? "/moderation"
                    : item.key === "finance"
                      ? "/finance"
                      : item.key === "support"
                        ? "/support"
                        : item.key === "reviews"
                          ? "/reviews"
                          : item.key === "cms"
                            ? "/cms"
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
