import { ChevronDown, cn } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { isActivePath, type NavGroup } from "./nav-config";

/** A queue size; `more` when only the first page was counted, shown as "20+". */
export interface NavBadge {
  count: number;
  more?: boolean;
}
export type NavBadges = Partial<Record<"kyc" | "moderation" | "support", NavBadge>>;

/** "20" or "20+". */
export function badgeText(badge: NavBadge): string {
  return `${badge.count}${badge.more ? "+" : ""}`;
}

/**
 * The admin navigation: every real screen, in collapsible groups. Used as the desktop sidebar and,
 * inside the Menu panel, on small screens. The group that holds the current page starts open; the
 * others start closed and the person opens what they need.
 */
export function GroupedNav({
  groups,
  pathname,
  badges,
  onNavigate,
  className,
}: {
  /** Only the groups and items this person may use (see `useNavGroups`). */
  groups: readonly NavGroup[];
  pathname: string;
  badges: NavBadges;
  /** Called after a link is followed, so the mobile panel can close. */
  onNavigate?: () => void;
  className?: string;
}) {
  const t = useTranslations("common.adminNav");
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  return (
    <ul className={cn("space-y-1", className)}>
      {groups.map((group) => {
        const holdsCurrent = group.items.some((item) => isActivePath(pathname, item.to));
        const open = toggled[group.key] ?? holdsCurrent;
        const panelId = `admin-nav-${group.key}`;
        const groupName = t(`navGroups.${group.key}`);
        const pending = group.items.reduce<NavBadge>(
          (sum, item) => {
            const b = item.badgeKey ? badges[item.badgeKey] : undefined;
            return b ? { count: sum.count + b.count, more: Boolean(sum.more || b.more) } : sum;
          },
          { count: 0, more: false },
        );
        return (
          <li key={group.key}>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setToggled((prev) => ({ ...prev, [group.key]: !open }))}
              className={cn(
                "flex min-h-12 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-semibold uppercase tracking-wide",
                "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              )}
            >
              <span className="flex-1">{groupName}</span>
              {!open && pending.count > 0 ? (
                <span
                  aria-label={badgeText(pending)}
                  className="min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs font-semibold leading-5 text-destructive-foreground"
                >
                  {badgeText(pending)}
                </span>
              ) : null}
              <ChevronDown
                aria-hidden="true"
                className={cn("size-4 shrink-0 transition-transform", open ? "rotate-180" : "")}
              />
            </button>
            <ul id={panelId} hidden={!open} className="space-y-1 pb-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = isActivePath(pathname, item.to);
                const badge = item.badgeKey ? badges[item.badgeKey] : undefined;
                return (
                  <li key={item.key}>
                    <Link
                      to={item.to}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-12 items-center gap-3 rounded-md px-3 text-base font-medium",
                        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                        active
                          ? "bg-primary/10 font-semibold text-primary"
                          : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                      )}
                    >
                      <Icon aria-hidden="true" className="size-5 shrink-0" />
                      <span>{t(`items.${item.key}`)}</span>
                      {badge && badge.count > 0 ? (
                        <span
                          aria-label={badgeText(badge)}
                          className="ml-auto min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs font-semibold leading-5 text-destructive-foreground"
                        >
                          {badgeText(badge)}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
