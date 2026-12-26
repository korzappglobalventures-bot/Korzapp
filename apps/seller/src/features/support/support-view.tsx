import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  FormMessage,
  Input,
  NotFoundState,
  Select,
  Skeleton,
  StatusChip,
  Textarea,
  buttonVariants,
  focusFirstInvalid,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { failedBeforeData, LoadMore } from "../shell/load-more";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import * as api from "./api";
import { mapSupportError, type SupportErrorKey } from "./errors";
import { useSupportAction, useThread, useTicketPictures, useTickets } from "./hooks";
import { TICKET_CATEGORIES } from "./schema";
import { useSellerToast } from "../shell/seller-page";

const asLocale = (l: string) => (l === "hi" ? "hi" : "en");

/** Words another screen puts into a new ticket (e.g. "Question this line" on the statement); the seller can change all of it. */
export type TicketPrefill = { category?: string; subject?: string; body?: string };

/** Raise a ticket. The idempotency key lives as long as the form, so a double tap sends one ticket. */
function NewTicketForm({
  onDone,
  prefill,
}: {
  onDone: (id: string) => void;
  prefill?: TicketPrefill | undefined;
}) {
  const t = useTranslations("sellerSupport");
  const key = useRef(crypto.randomUUID());
  const [category, setCategory] = useState(
    prefill?.category && (TICKET_CATEGORIES as readonly string[]).includes(prefill.category)
      ? prefill.category
      : "",
  );
  const [subject, setSubject] = useState(prefill?.subject ?? "");
  const [body, setBody] = useState(prefill?.body ?? "");
  const [bad, setBad] = useState<string[]>([]);
  const [error, setError] = useState<SupportErrorKey | null>(null);
  const submit = useSupportAction(api.submitTicket);
  const formRef = useRef<HTMLFormElement>(null);

  const go = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const b: string[] = [];
    if (!category) b.push("category");
    if (subject.trim() === "" || subject.trim().length > 200) b.push("subject");
    if (body.trim() === "" || body.trim().length > 8000) b.push("body");
    setBad(b);
    if (b.length > 0) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    try {
      const made = await submit.mutateAsync({
        category,
        subject: subject.trim(),
        body: body.trim(),
        idempotencyKey: key.current,
      });
      onDone(made.id);
    } catch (err) {
      setError(mapSupportError(err));
    }
  };
  // A message that says what to do, under the field it is about (wave 1 T3).
  const err = (name: "category" | "subject" | "body") =>
    bad.includes(name) ? t(`form.errors.${name}`) : undefined;
  return (
    <form ref={formRef} onSubmit={(e) => void go(e)} noValidate className="space-y-3">
      <h2 className="text-lg font-semibold">{t("form.title")}</h2>
      <Field label={t("form.category")} required error={err("category")}>
        {(control) => (
          <Select
            size="lg"
            {...control}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t("form.categoryPlaceholder")}</option>
            {TICKET_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`categories.${c}` as never)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("form.subject")} required error={err("subject")}>
        {(control) => (
          <Input
            size="lg"
            maxLength={200}
            {...control}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("form.body")} required error={err("body")}>
        {(control) => (
          <Textarea
            rows={5}
            maxLength={8000}
            {...control}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        )}
      </Field>
      <FormMessage tone="error">{error ? t(`errors.${error}` as never) : null}</FormMessage>
      <Button type="submit" size="lg" disabled={submit.isPending}>
        {submit.isPending ? t("form.sending") : t("form.submit")}
      </Button>
    </form>
  );
}

/** The shop's tickets, newest first, and a form to raise one (opened at once, filled in, when `prefill` is given). */
export function SupportListView({
  prefill,
  onPrefillUsed,
}: {
  prefill?: TicketPrefill | undefined;
  /** Called when the form opened from a prefill is closed, so the address bar drops the words. */
  onPrefillUsed?: () => void;
} = {}) {
  const t = useTranslations("sellerSupport");
  const locale = asLocale(useLocale());
  const navigate = useNavigate();
  const [creating, setCreating] = useState(prefill !== undefined);
  const q = useTickets();
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  if (creating)
    return (
      <div className="space-y-3">
        <NewTicketForm
          prefill={prefill}
          onDone={(id) => void navigate({ to: "/support/$ticketId", params: { ticketId: id } })}
        />
        <Button
          variant="ghost"
          size="lg"
          onClick={() => {
            setCreating(false);
            onPrefillUsed?.();
          }}
        >
          {t("form.cancel")}
        </Button>
      </div>
    );
  return (
    <div className="space-y-4">
      <Button size="lg" onClick={() => setCreating(true)}>
        {t("list.new")}
      </Button>
      {failedBeforeData(q) ? (
        <ErrorState
          title={t("errorTitle")}
          hint={t("errorHint")}
          retryLabel={t("retry")}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
        />
      ) : !q.data ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={t("list.empty")} />
      ) : (
        <ul className="space-y-3">
          {items.map((i) => (
            <li key={i.id}>
              <Link
                to="/support/$ticketId"
                params={{ ticketId: i.id }}
                className="block rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Card className="space-y-2 p-4">
                  <p className="text-base font-medium">
                    {i.ticket_no} · {i.subject}
                  </p>
                  <StatusChip
                    machine="ticket"
                    status={i.status}
                    label={t(`status.${i.status}` as never)}
                    fallbackLabel={t("statusUnknown")}
                  />
                  <p className="text-sm text-muted-foreground">
                    {i.order_no ? `${t("list.aboutOrder", { orderNo: i.order_no })} · ` : ""}
                    {formatDateTime(i.created_at, locale)}
                  </p>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <LoadMore
        hasNextPage={q.hasNextPage}
        isFetchingNextPage={q.isFetchingNextPage}
        isFetchNextPageError={q.isFetchNextPageError}
        fetchNextPage={() => q.fetchNextPage()}
      />
    </div>
  );
}

/** The customer's pictures on one message: small links that open the full picture in a new tab. */
export function Pictures({ urls }: { urls: string[] | undefined }) {
  const t = useTranslations("sellerSupport");
  if (!urls || urls.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2 pt-1" aria-label={t("thread.pictures")}>
      {urls.map((url, n) => (
        <li key={url}>
          <a href={url} target="_blank" rel="noreferrer">
            <img
              src={url}
              alt={t("thread.pictureAlt", { n: n + 1 })}
              loading="lazy"
              className="size-20 rounded-md border border-border object-cover"
            />
            <span className="sr-only"> {t("thread.openPicture")}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** One ticket: the conversation and a reply box (hidden once the ticket is resolved or closed). */
export function SupportThreadView({ ticketId }: { ticketId: string }) {
  const t = useTranslations("sellerSupport");
  const locale = asLocale(useLocale());
  const q = useThread(ticketId);
  const pictures = useTicketPictures(ticketId);
  const post = useSupportAction(api.postMessage);
  const showSkeleton = useDelayed(q.isPending);
  const [body, setBody] = useState("");
  const [empty, setEmpty] = useState(false);
  const [error, setError] = useState<SupportErrorKey | null>(null);
  const { toast } = useSellerToast();

  // The page's back link to all tickets stays above these states (it lives in the route).
  if (failedBeforeData(q))
    return q.error?.message === "not_found" ? (
      <NotFoundState
        title={t("notFound")}
        hint={t("notFoundHint")}
        back={
          <Link to="/support" className={buttonVariants({ variant: "outline", size: "lg" })}>
            {t("thread.back")}
          </Link>
        }
      />
    ) : (
      <ErrorState
        title={t("threadErrorTitle")}
        hint={t("errorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  if (!q.data) return showSkeleton ? <Skeleton className="h-40 w-full" aria-busy="true" /> : null;

  const ticket = q.data.pages[0]!.ticket;
  const messages = q.data.pages.flatMap((p) => p.messages);
  const closed = ticket.status === "resolved" || ticket.status === "closed";
  const author = (m: { author_type: string; mine?: boolean | null | undefined }) =>
    m.mine
      ? t("thread.you")
      : t(
          (["staff", "customer", "seller"].includes(m.author_type)
            ? `thread.author.${m.author_type}`
            : "thread.author.other") as never,
        );

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (body.trim() === "") {
      setEmpty(true);
      return;
    }
    setEmpty(false);
    try {
      await post.mutateAsync({ ticketId, body: body.trim() });
      setBody("");
      toast({ message: t("thread.sent"), tone: "success" });
    } catch (err) {
      setError(mapSupportError(err));
    }
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-2 p-4">
        <h2 className="text-lg font-semibold">
          {ticket.ticket_no} · {ticket.subject}
        </h2>
        <StatusChip
          machine="ticket"
          status={ticket.status}
          label={t(`status.${ticket.status}` as never)}
          fallbackLabel={t("statusUnknown")}
        />
        <p className="text-sm text-muted-foreground">
          {ticket.order_no ? `${t("list.aboutOrder", { orderNo: ticket.order_no })} · ` : ""}
          {formatDateTime(ticket.created_at, locale)}
        </p>
      </Card>
      <ul className="space-y-3" aria-label={t("thread.title")}>
        {messages.map((m) => (
          <li key={m.id}>
            <Card className={`space-y-1 p-3 ${m.mine ? "border-primary" : ""}`}>
              <p className="text-sm font-medium">
                {author(m)}{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  {formatDateTime(m.created_at, locale)}
                </span>
              </p>
              <p className="whitespace-pre-wrap text-sm">{m.body}</p>
              <Pictures urls={pictures.data?.[m.id]} />
            </Card>
          </li>
        ))}
      </ul>
      <LoadMore
        hasNextPage={q.hasNextPage}
        isFetchingNextPage={q.isFetchingNextPage}
        isFetchNextPageError={q.isFetchNextPageError}
        fetchNextPage={() => q.fetchNextPage()}
      />
      {closed ? (
        <Alert variant="info">
          {t("thread.closedNote", { status: t(`status.${ticket.status}` as never) })}
        </Alert>
      ) : (
        <form onSubmit={(e) => void send(e)} noValidate className="space-y-2">
          <Field label={t("thread.replyLabel")} error={empty ? t("thread.empty") : undefined}>
            {(control) => (
              <Textarea
                {...control}
                value={body}
                maxLength={8000}
                onChange={(e) => setBody(e.target.value)}
              />
            )}
          </Field>
          <FormMessage tone="error">{error ? t(`errors.${error}` as never) : null}</FormMessage>
          <Button type="submit" size="lg" disabled={post.isPending}>
            {post.isPending ? t("thread.sending") : t("thread.send")}
          </Button>
        </form>
      )}
    </div>
  );
}
