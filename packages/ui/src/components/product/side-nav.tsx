import { cn } from "../../lib/cn";
import { visibleNavItems, type BottomNavItem, type RenderNavLink } from "./bottom-nav";

const defaultRenderLink: RenderNavLink = ({ item, className, children }) => (
  <a href={item.href} className={className} aria-current={item.active ? "page" : undefined}>
    {children}
  </a>
);

/**
 * Desktop sidebar for the seller panel (docs/DESIGN.md section 2.2: "Desktop adds a sidebar; the
 * same routes and components"). It takes the same items as `BottomNav` and follows the same rules:
 * it renders nothing below two items and ignores anything past the fifth. It is `md` and up only,
 * the exact opposite of `BottomNav`, so the two are never visible at once.
 */
export function SideNav({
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
        "hidden w-56 shrink-0 border-r border-border bg-background p-3 md:sticky md:top-14 md:block md:h-[calc(100dvh-3.5rem)] md:self-start",
        className,
      )}
    >
      <ul className="space-y-1">
        {shown.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.key}>
              {renderLink({
                item,
                className: cn(
                  "flex min-h-12 items-center gap-3 rounded-lg px-3 text-base font-medium",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  item.active
                    ? "bg-primary/10 font-semibold text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                ),
                children: (
                  <>
                    <Icon aria-hidden="true" className="size-5 shrink-0" />
                    <span>{item.label}</span>
                    {item.badge !== undefined ? (
                      <span
                        aria-hidden="true"
                        className="ml-auto min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs font-semibold leading-5 text-destructive-foreground"
                      >
                        {item.badge}
                      </span>
                    ) : null}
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
