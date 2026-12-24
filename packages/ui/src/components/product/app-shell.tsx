import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { BottomNav, visibleNavItems, type BottomNavItem, type RenderNavLink } from "./bottom-nav";
import { SideNav } from "./side-nav";

/**
 * Frame for every signed-in screen of the seller and admin apps: header landmark, navigation, and
 * the page content. The same items drive both navs: `BottomNav` below `md`, `SideNav` from `md` up,
 * so only one is ever visible. Each page renders its own `<main id="main-content">` (the skip
 * link's target lives in the app root), so the shell adds no second `main`.
 */
export function AppShell({
  header,
  navItems = [],
  navLabel,
  renderNavLink,
  sidebar,
  children,
}: {
  header: ReactNode;
  navItems?: readonly BottomNavItem[];
  navLabel: string;
  renderNavLink?: RenderNavLink;
  /** Replaces the flat `SideNav` (for example the admin app's grouped, collapsible sidebar). */
  sidebar?: ReactNode;
  children: ReactNode;
}) {
  const hasNav = visibleNavItems(navItems).length > 0;
  const link = renderNavLink ? { renderLink: renderNavLink } : {};
  return (
    <div className="flex min-h-dvh flex-col">
      {header}
      <div className="flex flex-1">
        {sidebar ? (
          <div data-print="hide" className="contents">
            {sidebar}
          </div>
        ) : (
          <SideNav items={navItems} label={navLabel} {...link} />
        )}
        {/* Room for the fixed bottom bar on small screens, so it never covers the page's end. */}
        <div className={cn("min-w-0 flex-1", hasNav && "pb-20 md:pb-0 print:pb-0")}>{children}</div>
      </div>
      <BottomNav items={navItems} label={navLabel} {...link} />
    </div>
  );
}
