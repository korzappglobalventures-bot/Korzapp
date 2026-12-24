import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { Alert, buttonVariants } from "@korza/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localePath } from "../../../../../../features/catalog/paths";
import { getTicket } from "../../../../../../features/support/api";
import { getTicketPictures } from "../../../../../../features/support/pictures";
import { wave3T } from "../../../../../../features/wave3/wave3-t";
import { ReplyForm } from "../../../../../../features/support/reply-form";
import { StatusPill } from "../../../../../../features/support/status-pill";
import { supportT } from "../../../../../../features/support/support-t";
import { IntlProvider } from "../../../../../../i18n/intl-provider";
import { withSignIn } from "../../../../../../lib/auth-guard";
import { frameClassName } from "../../../../../../features/layout/page-frame";

type Params = Promise<{ locale: string; id: string }>;
type Search = Promise<{ created?: string | string[]; after?: string | string[] }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: supportT(locale)("help.ticketsTitle"), robots: { index: false } };
}

function formatDateTime(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

async function Thread({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !UUID.test(id)) notFound();
  const sp = await searchParams;
  const afterRaw = first(sp.after);
  const after = afterRaw && /^[0-9]{1,18}$/.test(afterRaw) ? Number(afterRaw) : null;
  const t = supportT(locale);
  const thread = await withSignIn(locale, `/help/tickets/${id}`, () => getTicket(id, after));
  if (!thread) notFound();
  const { ticket, messages } = thread;
  const pictures = await getTicketPictures(ticket.id);
  const w3 = wave3T(locale);
  const open = ticket.status !== "resolved" && ticket.status !== "closed";
  const author = (m: (typeof messages)[number]) =>
    m.mine ? t("thread.you") : m.authorType === "seller" ? t("thread.seller") : t("thread.korza");

  return (
    <>
      {first(sp.created) === "1" ? (
        <Alert variant="success">{t("thread.created", { ticketNo: ticket.ticketNo })}</Alert>
      ) : null}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold break-words">{ticket.subject}</h1>
          <StatusPill status={ticket.status} label={t(`status.${ticket.status}`)} />
        </div>
        <p className="text-sm text-muted-foreground">
          {t("thread.ticketNo", { ticketNo: ticket.ticketNo })}
          {ticket.orderNo ? ` · ${t("help.aboutOrder", { orderNo: ticket.orderNo })}` : ""}
        </p>
      </div>

      <section aria-labelledby="thread-messages" className="flex flex-col gap-3">
        <h2 id="thread-messages" className="text-lg font-semibold">
          {t("thread.messagesTitle")}
        </h2>
        <ol className="flex flex-col gap-3">
          {messages.map((m) => (
            <li
              key={m.id}
              className={`flex flex-col gap-1 rounded-lg border border-border p-3 ${m.mine ? "bg-muted" : "bg-background"}`}
            >
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{author(m)}</span> ·{" "}
                {formatDateTime(m.createdAt, locale)}
              </p>
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
              {(pictures.get(m.id) ?? []).length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {(pictures.get(m.id) ?? []).map((p, n) => (
                    <li key={n}>
                      <a href={p.url} target="_blank" rel="noreferrer" className="inline-block">
                        <img
                          src={p.url}
                          alt={w3("ticketPhotos.alt", { n: n + 1 })}
                          width={96}
                          height={96}
                          loading="lazy"
                          decoding="async"
                          className="size-24 rounded-lg border border-border object-cover"
                        />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
        {thread.messagesNext !== null ? (
          <p>
            <Link
              href={`${localePath(locale, `/help/tickets/${id}`)}?after=${thread.messagesNext}`}
              className="inline-flex min-h-11 items-center underline underline-offset-4"
            >
              {t("thread.nextMessages")}
            </Link>
          </p>
        ) : null}
      </section>

      {open ? (
        <IntlProvider
          locale={locale}
          messages={{
            ...getMessages(locale, ["support"]),
            wave3Storefront: {
              ticketPhotos: getMessages(locale, ["wave3Storefront"]).wave3Storefront.ticketPhotos,
            },
          }}
        >
          <ReplyForm ticketId={ticket.id} />
        </IntlProvider>
      ) : (
        <div className="flex flex-col gap-3">
          <p>{t("thread.closedNote", { status: t(`status.${ticket.status}`) })}</p>
          <div>
            <Link href={localePath(locale, "/help/new")} className={buttonVariants({})}>
              {t("thread.newTicket")}
            </Link>
          </div>
        </div>
      )}
      <p>
        <Link
          href={localePath(locale, "/help")}
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {t("thread.back")}
        </Link>
      </p>
    </>
  );
}

export default function TicketPage(props: { params: Params; searchParams: Search }) {
  return (
    <div className={frameClassName("reading")}>
      <Suspense fallback={<p className="text-muted-foreground">…</p>}>
        <Thread {...props} />
      </Suspense>
    </div>
  );
}
