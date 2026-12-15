import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Skeleton,
  Textarea,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import * as api from "./api";
import { mapSupportError, type SupportErrorKey } from "./errors";
import { useCurrentUserId, useSupportStaff, useThread, useTicketAction } from "./hooks";
import { asLocale } from "./support-view";
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type Ticket,
  type TicketMessage,
  type TicketPriority,
  type TicketStatus,
} from "./schema";

const selectClass =
  "h-11 rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function Controls({ ticket }: { ticket: Ticket }) {
  const t = useTranslations("adminSupport");
  const me = useCurrentUserId();
  const staff = useSupportStaff();
  const [error, setError] = useState<SupportErrorKey | null>(null);
  const assign = useTicketAction((assignee: string | null) =>
    api.assignTicket(ticket.id, assignee),
  );
  const status = useTicketAction((s: TicketStatus) => api.setStatus(ticket.id, s));
  const priority = useTicketAction((p: TicketPriority) => api.setPriority(ticket.id, p));
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(mapSupportError(e));
    }
  };
  const mine = !!me.data && ticket.assigned_to === me.data;
  const staffLabel = (id: string, name: string | null) =>
    name ?? t("controls.staffNoName", { suffix: id.slice(-4) });
  const staffList = staff.data ?? [];
  const assignee = ticket.assigned_to
    ? staffList.find((s) => s.id === ticket.assigned_to)
    : undefined;
  const busy = assign.isPending || status.isPending || priority.isPending;
  return (
    <Card className="space-y-3 p-4">
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t("controls.status")}</span>
          <select
            className={selectClass}
            value={ticket.status}
            disabled={busy}
            onChange={(e) => void run(() => status.mutateAsync(e.target.value as TicketStatus))}
          >
            {TICKET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}` as never)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t("controls.priority")}</span>
          <select
            className={selectClass}
            value={ticket.priority}
            disabled={busy}
            onChange={(e) => void run(() => priority.mutateAsync(e.target.value as TicketPriority))}
          >
            {TICKET_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t(`priority.${p}` as never)}
              </option>
            ))}
          </select>
        </label>
        {staff.isSuccess ? (
          <label className="space-y-1 text-sm">
            <span className="block font-medium">{t("controls.assignTo")}</span>
            <select
              className={selectClass}
              value={ticket.assigned_to ?? ""}
              disabled={busy}
              onChange={(e) => void run(() => assign.mutateAsync(e.target.value || null))}
            >
              <option value="">{t("controls.unassigned")}</option>
              {ticket.assigned_to && !assignee ? (
                <option value={ticket.assigned_to}>{t("controls.assignedToOther")}</option>
              ) : null}
              {staffList.map((s) => (
                <option key={s.id} value={s.id}>
                  {staffLabel(s.id, s.name)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="flex items-center gap-2">
          <span className="text-sm">
            {mine
              ? t("controls.assignedToMe")
              : ticket.assigned_to
                ? assignee
                  ? t("controls.assignedTo", { name: staffLabel(assignee.id, assignee.name) })
                  : t("controls.assignedToOther")
                : t("controls.unassigned")}
          </span>
          {mine ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void run(() => assign.mutateAsync(null))}
            >
              {t("controls.unassign")}
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={busy || !me.data}
              onClick={() => void run(() => assign.mutateAsync(me.data ?? null))}
            >
              {t("controls.assignToMe")}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

function Message({ m }: { m: TicketMessage }) {
  const t = useTranslations("adminSupport");
  const locale = asLocale(useLocale());
  const internal = m.is_internal === true;
  return (
    <li>
      <Card className={`space-y-1 p-3 ${internal ? "border-dashed bg-muted" : ""}`}>
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {t(`author.${m.author_type}` as never)}
          {internal ? (
            <span className="rounded-full border border-border px-2 py-0.5 text-xs">
              {t("thread.internalBadge")}
            </span>
          ) : null}
          <span className="text-xs font-normal text-muted-foreground">
            {formatDateTime(m.created_at, locale)}
          </span>
        </p>
        <p className="whitespace-pre-wrap text-sm">{m.body}</p>
      </Card>
    </li>
  );
}

function ReplyBox({ ticketId, closed }: { ticketId: string; closed: boolean }) {
  const t = useTranslations("adminSupport");
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [error, setError] = useState<SupportErrorKey | null>(null);
  const [tooShort, setTooShort] = useState(false);
  const post = useTicketAction(api.postMessage);
  if (closed) return <Alert variant="info">{t("thread.closedNote")}</Alert>;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (body.trim() === "") {
      setTooShort(true);
      return;
    }
    setTooShort(false);
    try {
      await post.mutateAsync({ ticketId, body: body.trim(), internal });
      setBody("");
    } catch (err) {
      setError(mapSupportError(err));
    }
  };
  return (
    <form onSubmit={(e) => void send(e)} noValidate className="space-y-2">
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <Field
        label={internal ? t("thread.noteLabel") : t("thread.replyLabel")}
        error={tooShort ? t("thread.empty") : undefined}
      >
        {(c) => (
          <Textarea
            {...c}
            value={body}
            maxLength={8000}
            onChange={(e) => setBody(e.target.value)}
          />
        )}
      </Field>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-5"
          checked={internal}
          onChange={(e) => setInternal(e.target.checked)}
        />
        {t("thread.internalToggle")}
      </label>
      <Button type="submit" disabled={post.isPending}>
        {post.isPending ? t("working") : internal ? t("thread.addNote") : t("thread.send")}
      </Button>
    </form>
  );
}

/** One ticket: header and controls, the thread (internal notes marked), and the reply box. */
export function TicketView({ ticketId }: { ticketId: string }) {
  const t = useTranslations("adminSupport");
  const locale = asLocale(useLocale());
  const q = useThread(ticketId);
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError)
    return (
      <EmptyState
        role="alert"
        title={t(q.error.message === "not_found" ? "notFound" : "errorTitle")}
        action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
      />
    );
  if (q.isPending)
    return showSkeleton ? <Skeleton className="h-40 w-full" aria-busy="true" /> : null;

  const pages = q.data.pages;
  const ticket = pages[0]!.ticket;
  const messages = pages.flatMap((p) => p.messages);
  const closed = ticket.status === "closed" || ticket.status === "resolved";

  return (
    <div className="space-y-4">
      <Link to="/support" className="inline-flex min-h-11 items-center text-sm underline">
        {t("thread.back")}
      </Link>
      <Card className="space-y-1 p-4">
        <h2 className="text-lg font-semibold">
          {ticket.ticket_no} · {ticket.subject}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t(`requester.${ticket.requester_type ?? "customer"}` as never)}
          {` · ${t("queue.category", { category: ticket.category })}`}
          {` · ${t("queue.raised", { when: formatDateTime(ticket.created_at, locale) })}`}
        </p>
        {ticket.order_id ? (
          <p className="text-sm">
            <Link
              to="/orders/$orderId"
              params={{ orderId: ticket.order_id }}
              className="inline-flex min-h-11 items-center underline"
            >
              {t("thread.orderLink", { orderNo: ticket.order_no ?? "" })}
            </Link>
          </p>
        ) : null}
        {ticket.first_response_due_at || ticket.resolve_due_at ? (
          <p className="text-xs text-muted-foreground">
            {ticket.first_response_due_at
              ? t("thread.firstResponseDue", {
                  when: formatDateTime(ticket.first_response_due_at, locale),
                })
              : ""}
            {ticket.resolve_due_at
              ? ` ${t("thread.resolveDue", { when: formatDateTime(ticket.resolve_due_at, locale) })}`
              : ""}
          </p>
        ) : null}
      </Card>
      <Controls ticket={ticket} />
      <section aria-label={t("thread.title")} className="space-y-3">
        <ul className="space-y-3">
          {messages.map((m) => (
            <Message key={m.id} m={m} />
          ))}
        </ul>
        {q.hasNextPage ? (
          <Button
            variant="outline"
            className="w-full"
            disabled={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            {q.isFetchingNextPage ? t("working") : t("thread.nextMessages")}
          </Button>
        ) : null}
      </section>
      <ReplyBox ticketId={ticketId} closed={closed} />
    </div>
  );
}
