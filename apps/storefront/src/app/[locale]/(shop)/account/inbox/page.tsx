import { isLocale, type Locale } from "@korza/i18n";
import { Bell, buttonVariants, EmptyState } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountFrame, AccountSkeleton } from "../../../../../features/account/account-frame";
import { localePath } from "../../../../../features/catalog/paths";
import { getInbox } from "../../../../../features/inbox/api";
import { parseCursor } from "../../../../../features/inbox/core";
import { InboxList } from "../../../../../features/inbox/inbox-list";
import { wave3T, type Wave3T } from "../../../../../features/wave3/wave3-t";
import { withSignIn } from "../../../../../lib/auth-guard";

type Params = Promise<{ locale: string }>;
type Search = Promise<{ after?: string | string[]; unread?: string | string[] }>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: wave3T(locale)("inbox.title"), robots: { index: false } };
}

async function Body({
  locale,
  t,
  searchParams,
}: {
  locale: Locale;
  t: Wave3T;
  searchParams: Search;
}) {
  const sp = await searchParams;
  const cursor = parseCursor(first(sp.after));
  const unreadOnly = first(sp.unread) === "1";
  const page = await withSignIn(locale, "/account/inbox", () => getInbox(cursor, unreadOnly));
  if (page.items.length === 0 && !cursor) {
    return (
      <EmptyState
        icon={<Bell />}
        title={unreadOnly ? t("inbox.emptyUnread") : t("inbox.empty")}
        hint={unreadOnly ? undefined : t("inbox.emptyHint")}
        action={
          unreadOnly ? (
            <Link
              href={localePath(locale, "/account/inbox")}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("inbox.emptyAction")}
            </Link>
          ) : undefined
        }
      />
    );
  }
  return (
    <InboxList
      locale={locale}
      t={t}
      page={page}
      unreadOnly={unreadOnly}
      basePath="/account/inbox"
    />
  );
}

export default async function InboxPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = wave3T(locale);
  return (
    <AccountFrame locale={locale} current="inbox" title={t("inbox.title")} intro={t("inbox.intro")}>
      <Suspense fallback={<AccountSkeleton kind="list" />}>
        <Body locale={locale} t={t} searchParams={searchParams} />
      </Suspense>
    </AccountFrame>
  );
}
