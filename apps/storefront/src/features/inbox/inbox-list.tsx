import type { Locale } from "@korza/i18n";
import { buttonVariants, cn, formatDate } from "@korza/ui";
import Link from "next/link";
import { localePath } from "../catalog/paths";
import { w3dyn, type Wave3T } from "../wave3/wave3-t";
import { markAllInboxRead, markInboxRead } from "./actions";
import { hrefFor, sentence } from "./core";
import type { InboxPage } from "./types";

/**
 * The customer's inbox lines, newest first. Server-rendered: each line is a link to its order, return or ticket, and an
 * unread line has its own "Mark as read" form button (no client script). The text is built here from the line's kind and
 * its plain scalar params, so no free text from anyone else can appear.
 */
export function InboxList({
  locale,
  t,
  page,
  unreadOnly,
  basePath,
}: {
  locale: Locale;
  t: Wave3T;
  page: InboxPage;
  unreadOnly: boolean;
  basePath: string;
}) {
  const base = localePath(locale, basePath);
  const filterLink = (href: string, label: string, on: boolean) => (
    <Link
      href={href}
      aria-current={on ? "true" : undefined}
      className={cn(
        "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium",
        on ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-secondary",
      )}
    >
      {label}
    </Link>
  );
  const more = page.next
    ? `${base}?after=${encodeURIComponent(JSON.stringify(page.next))}${unreadOnly ? "&unread=1" : ""}`
    : null;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t("inbox.listLabel")} className="flex flex-wrap gap-2">
          {filterLink(base, t("inbox.filterAll"), !unreadOnly)}
          {filterLink(`${base}?unread=1`, t("inbox.filterUnread"), unreadOnly)}
        </nav>
        {page.unreadCount > 0 ? (
          <form action={markAllInboxRead}>
            <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("inbox.markAllRead")}
            </button>
          </form>
        ) : null}
      </div>
      {page.unreadCount > 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t("inbox.unreadCount", { count: page.unreadCount })}
        </p>
      ) : null}
      <ul className="flex flex-col gap-2" aria-label={t("inbox.listLabel")}>
        {page.items.map((item) => {
          const s = sentence(item);
          const text = w3dyn(t, `inbox.${s.key}`, s.values);
          return (
            <li
              key={item.id}
              data-unread={item.read ? undefined : ""}
              className={cn(
                "flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3",
                item.read ? "border-border" : "border-primary/40 bg-primary/5",
              )}
            >
              <Link
                href={localePath(locale, hrefFor(item))}
                className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-0.5 underline-offset-4 hover:underline"
              >
                <span className={cn("text-sm", item.read ? "" : "font-semibold")}>
                  {item.read ? null : <span className="sr-only">{t("inbox.unreadChip")}: </span>}
                  {text}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatDate(item.createdAt, locale)}
                </span>
              </Link>
              {item.read ? null : (
                <form action={markInboxRead}>
                  <input type="hidden" name="id" value={item.id} />
                  <button
                    type="submit"
                    aria-label={t("inbox.markReadFor", { text })}
                    className={buttonVariants({ variant: "ghost", size: "sm" })}
                  >
                    {t("inbox.markRead")}
                  </button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      {more ? (
        <p>
          <Link
            href={more}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("inbox.older")}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
