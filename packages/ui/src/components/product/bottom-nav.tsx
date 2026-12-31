import {
  Award,
  Bell,
  ChartColumn,
  ClipboardList,
  CreditCard,
  Ellipsis,
  FileText,
  FolderTree,
  Gavel,
  House,
  Layers,
  LayoutDashboard,
  LayoutPanelTop,
  LifeBuoy,
  MessageSquareWarning,
  Package,
  Percent,
  Power,
  ReceiptText,
  RotateCcw,
  ScrollText,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  Store,
  Tag,
  TicketPercent,
  Truck,
  UserCog,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** docs/DESIGN.md section 2.2: the seller bottom navigation has at most five items. */
export const BOTTOM_NAV_MAX_ITEMS = 5;
/** One destination is not a navigation: the bar only appears once there are at least two. */
export const BOTTOM_NAV_MIN_ITEMS = 2;

export interface BottomNavItem {
  key: string;
  /** Visible text. Icons are always paired with a label (docs/DESIGN.md section 4). */
  label: string;
  icon: LucideIcon;
  href: string;
  active?: boolean;
  /** A pending-count pill, e.g. a queue size. Omit when there is nothing to flag. */
  badge?: number | string;
}

/** The items that will actually render, or an empty list when the bar should stay hidden. */
export function visibleNavItems(items: readonly BottomNavItem[]): BottomNavItem[] {
  return items.length < BOTTOM_NAV_MIN_ITEMS ? [] : items.slice(0, BOTTOM_NAV_MAX_ITEMS);
}

/**
 * Icons for the seller destinations in docs/DESIGN.md section 2.2, so apps pick one by name and
 * do not need their own icon dependency.
 */
export const navIcons = {
  home: House,
  orders: ClipboardList,
  catalog: Package,
  delivery: Truck,
  payments: Wallet,
  more: Ellipsis,
  bell: Bell,
  dashboard: LayoutDashboard,
  kyc: ShieldCheck,
  moderation: Gavel,
  support: LifeBuoy,
  reviews: Star,
  reports: ChartColumn,
  cms: LayoutPanelTop,
  // Admin side nav (wave 1 T8): one icon per destination, so an icon still helps to find an item.
  returns: RotateCcw,
  sellers: Store,
  maker: Award,
  governance: FolderTree,
  waves: Layers,
  brands: Tag,
  fees: Percent,
  coupons: TicketPercent,
  trust: ShieldAlert,
  grievances: MessageSquareWarning,
  compliance: ScrollText,
  audit: ReceiptText,
  flags: Power,
  customers: Users,
  staff: UserCog,
  pages: FileText,
  synonyms: Search,
  subscriptions: CreditCard,
} as const satisfies Record<string, LucideIcon>;

export type RenderNavLink = (props: {
  item: BottomNavItem;
  className: string;
  children: ReactNode;
}) => ReactNode;

const defaultRenderLink: RenderNavLink = ({ item, className, children }) => (
  <a href={item.href} className={className} aria-current={item.active ? "page" : undefined}>
    {children}
  </a>
);

/**
 * Data-driven bottom navigation for the seller app on small screens. The app passes only routes
 * that exist; the bar hides itself below two items and ignores anything past the fifth. Pass
 * `renderLink` to use the router's own Link (client-side navigation, active state).
 */
export function BottomNav({
  items,
  label,
  renderLink = defaultRenderLink,
  className,
}: {
  items: readonly BottomNavItem[];
  /** Accessible name of the `<nav>` landmark, translated by the app. */
  label: string;
  renderLink?: RenderNavLink;
  className?: string;
}) {
  const shown = visibleNavItems(items);
  if (shown.length === 0) return null;
  return (
    <nav
      data-print="hide"
      aria-label={label}
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden",
        className,
      )}
    >
      <ul className="flex">
        {shown.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.key} className="flex-1">
              {renderLink({
                item,
                className: cn(
                  "flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium",
                  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                  item.active ? "text-primary" : "text-muted-foreground",
                ),
                children: (
                  <>
                    <span className="relative">
                      <Icon aria-hidden="true" className="size-6" />
                      {item.badge !== undefined ? (
                        <span
                          aria-hidden="true"
                          className="absolute -right-2 -top-1 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-semibold leading-4 text-destructive-foreground"
                        >
                          {item.badge}
                        </span>
                      ) : null}
                    </span>
                    <span>{item.label}</span>
                  </>
                ),
              })}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
