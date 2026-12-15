import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { useUnreadCount } from "./hooks";

/** The header bell: opens the notification list and shows how many are unread (99+ capped). A failed count shows no number. */
export function NotificationBell() {
  const t = useTranslations("notifications");
  const q = useUnreadCount();
  const count = q.data ?? 0;
  return (
    <Link
      to="/notifications"
      className="relative inline-flex size-[max(2.75rem,var(--target-min,0px))] items-center justify-center rounded-md outline-offset-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
      aria-label={count > 0 ? t("bell.withCount", { count }) : t("bell.none")}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {count > 0 ? (
        <span
          aria-hidden="true"
          className="absolute right-1 top-1 min-w-5 rounded-full bg-primary px-1 text-center text-xs font-semibold leading-5 text-primary-foreground"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
