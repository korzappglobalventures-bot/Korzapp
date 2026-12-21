import { getMessages, isLocale, type Locale } from "@korza/i18n";
import {
  buttonVariants,
  Card,
  LifeBuoy,
  Package,
  ShoppingBag,
  Skeleton,
  Truck,
  User,
  Wallet,
} from "@korza/ui";
import type { ComponentType, SVGProps } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localePath } from "../../../../features/catalog/paths";
import { getFaqs } from "../../../../features/content/api";
import { TICKET_CATEGORIES, type TicketCategory } from "../../../../features/support/categories";

// One icon per help topic (decorative: the name is the text). A new category without an entry gets the help ring.
const CATEGORY_ICON: Partial<Record<TicketCategory, ComponentType<SVGProps<SVGSVGElement>>>> = {
  order: Package,
  delivery: Truck,
  payment_refund: Wallet,
  product: ShoppingBag,
  account: User,
  other: LifeBuoy,
};
import { listMyTickets } from "../../../../features/support/api";
import { supportT, type SupportT } from "../../../../features/support/support-t";
import { StatusPill } from "../../../../features/support/status-pill";
import { IntlProvider } from "../../../../i18n/intl-provider";
import { isAuthError } from "../../../../lib/rpc";
import { pageAlternates, socialMeta } from "../../../../lib/seo";

type Params = Promise<{ locale: string }>;
type Search = Promise<{ after?: string | string[] }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = supportT(locale);
  return {
    title: t("help.seoTitle"),
    description: t("help.seoDescription"),
    alternates: pageAlternates(locale, "/help"),
    ...socialMeta(locale, {
      title: t("help.seoTitle"),
      description: t("help.seoDescription"),
      path: "/help",
    }),
  };
}

/** The "older tickets" cursor travels in the URL as JSON; anything malformed is ignored (the database validates it again). */
function parseCursor(raw: string | undefined): { createdAt: string; id: string } | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { createdAt?: unknown; id?: unknown };
    return typeof o.createdAt === "string" && typeof o.id === "string"
      ? { createdAt: o.createdAt, id: o.id }
      : null;
  } catch {
    return null;
  }
}

function formatDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

async function Tickets({
  locale,
  t,
  searchParams,
}: {
  locale: Locale;
  t: SupportT;
  searchParams: Search;
}) {
  const sp = await searchParams;
  const cursor = parseCursor(Array.isArray(sp.after) ? sp.after[0] : sp.after);
  let page;
  try {
    page = await listMyTickets(cursor);
  } catch (e) {
    if (isAuthError(e)) {
      return (
        <p>
          {t("help.ticketsSignIn")}{" "}
          <Link
            href={`${localePath(locale, "/login")}?next=${encodeURIComponent(localePath(locale, "/help"))}`}
            className="underline underline-offset-4"
          >
            {t("help.signIn")}
          </Link>
        </p>
      );
    }
    throw e;
  }
  if (page.items.length === 0 && !cursor) return <p>{t("help.ticketsEmpty")}</p>;
  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["support"])}>
      <ul className="flex flex-col gap-3">
        {page.items.map((tk) => (
          <li key={tk.id}>
            <Link
              href={localePath(locale, `/help/tickets/${tk.id}`)}
              // No aria-label: the visible subject, status, number and date are the name (WCAG 2.5.3, label in name).
              className="flex min-h-11 flex-col gap-1 rounded-2xl border border-border p-3 hover:border-primary/40 hover:bg-secondary"
            >
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{tk.subject}</span>
                <StatusPill status={tk.status} label={t(`status.${tk.status}`)} />
              </span>
              <span className="text-sm text-muted-foreground">
                {tk.ticketNo} · {t("help.raisedOn", { date: formatDate(tk.createdAt, locale) })}
                {tk.orderNo ? ` · ${t("help.aboutOrder", { orderNo: tk.orderNo })}` : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {page.next ? (
        <p className="mt-3">
          <Link
            href={`${localePath(locale, "/help")}?after=${encodeURIComponent(JSON.stringify(page.next))}`}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("help.olderTickets")}
          </Link>
        </p>
      ) : null}
    </IntlProvider>
  );
}

/** The published FAQs from the admin Content desk (migration 0207); nothing is rendered when there are none. */
async function Faqs({ locale, t }: { locale: Locale; t: SupportT }) {
  const faqs = await getFaqs(locale);
  if (faqs.length === 0) return null;
  return (
    <section aria-labelledby="help-faq" className="flex flex-col gap-3">
      <h2 id="help-faq" className="text-lg font-semibold">
        {t("help.faqTitle")}
      </h2>
      <div className="flex flex-col gap-2">
        {faqs.map((f) => (
          <details key={f.id} className="rounded-2xl border border-border px-4 py-2">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">{f.question}</summary>
            <p className="whitespace-pre-line pt-1 text-muted-foreground">{f.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export default async function HelpPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = supportT(locale);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pb-8 pt-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold md:text-3xl">{t("help.title")}</h1>
        <p className="text-muted-foreground">{t("help.intro")}</p>
      </header>

      <Suspense fallback={null}>
        <Faqs locale={locale} t={t} />
      </Suspense>

      <section aria-labelledby="help-categories" className="flex flex-col gap-3">
        <h2 id="help-categories" className="text-lg font-semibold">
          {t("help.categoriesTitle")}
        </h2>
        {/* Two per row on a phone, three from 768 px: a topic is picked at a glance by its icon and name. */}
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {TICKET_CATEGORIES.map((key) => {
            const Icon = CATEGORY_ICON[key] ?? LifeBuoy;
            return (
              <li key={key}>
                <Link
                  href={`${localePath(locale, "/help/new")}?category=${key}`}
                  className="flex h-full min-h-11 flex-col gap-2 rounded-2xl border border-border p-3 hover:border-primary/40 hover:bg-secondary"
                >
                  <span
                    aria-hidden="true"
                    className="flex size-10 items-center justify-center rounded-full bg-secondary text-primary"
                  >
                    <Icon className="size-5" />
                  </span>
                  <span className="font-semibold">{t(`categories.${key}.name`)}</span>
                  <span className="text-sm text-muted-foreground">
                    {t(`categories.${key}.hint`)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="help-tickets" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="help-tickets" className="text-lg font-semibold">
            {t("help.ticketsTitle")}
          </h2>
          <Link href={localePath(locale, "/help/new")} className={buttonVariants({})}>
            {t("help.raiseTicket")}
          </Link>
        </div>
        <Suspense fallback={<Skeleton className="h-24 w-full" />}>
          <Tickets locale={locale} t={t} searchParams={searchParams} />
        </Suspense>
      </section>

      <Card className="flex flex-col gap-2 rounded-2xl bg-secondary p-4">
        <h2 className="text-lg font-semibold">{t("help.contactTitle")}</h2>
        <p>{t("help.contactBody")}</p>
        <p className="flex flex-wrap gap-x-6 gap-y-1">
          <Link
            href={localePath(locale, "/contact")}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("help.contactLink")}
          </Link>
          <Link
            href={localePath(locale, "/grievance")}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            {t("help.grievanceLink")}
          </Link>
        </p>
      </Card>
    </div>
  );
}
