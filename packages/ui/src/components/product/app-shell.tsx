import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { BottomNav, visibleNavItems, type BottomNavItem, type RenderNavLink } from "./bottom-nav";

/**
 * Frame for every signed-in screen of the seller and admin apps: header landmark, optional bottom
 * navigation, and the page content. Each page renders its own `<main id="main-content">` (the skip
 * link's target lives in the app root), so the shell adds no second `main`.
 */
export function AppShell({
  header,
  navItems = [],
  navLabel,
  renderNavLink,
  children,
}: {
  header: ReactNode;
  navItems?: readonly BottomNavItem[];
  navLabel: string;
  renderNavLink?: RenderNavLink;
  children: ReactNode;
}) {
  const hasNav = visibleNavItems(navItems).length > 0;
  return (
    <div className="flex min-h-dvh flex-col">
      {header}
      {/* Room for the fixed bottom bar, so it never covers the end of the page. */}
      <div className={cn("flex-1", hasNav && "pb-20 md:pb-0")}>{children}</div>
      <BottomNav
        items={navItems}
        label={navLabel}
        {...(renderNavLink ? { renderLink: renderNavLink } : {})}
      />
    </div>
  );
}
