import {
  Alert,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Field,
  FormMessage,
  Select,
  Skeleton,
  Textarea,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import {
  AdminBack,
  AdminMain,
  AdminPage,
  DeskForbidden,
  DeskLoadError,
  DeskNotFound,
  isForbidden,
} from "../shell/admin-page";
import { listSearchFor } from "../shell/list-return";
import * as api from "./api";
import { TicketPriorityChip, TicketStatusChip, useCategoryLabel } from "./chips";
import { mapSupportError, type SupportErrorKey } from "./errors";
import {
  useCurrentUserId,
  useSupportStaff,
  useThread,
  useTicketAction,
  useTicketPictures,
} from "./hooks";
import { asLocale, ticketTitle } from "./support-view";
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type Ticket,
  type TicketMessage,
  type TicketPriority,
  type TicketStatus,
} from "./schema";

/** Moving a ticket to one of these ends the conversation (the reply box goes), so it is confirmed first. */
const ENDING: readonly string[] = ["resolved", "closed"];
type SavedKey = "status" | "priority" | "assignee";

function Controls({ ticket }: { ticket: Ticket }) {
  const t = useTranslations("adminSupport");
  const me = useCurrentUserId();
  const staff = useSupportStaff();
  const [error, setError] = useState<SupportErrorKey | null>(null);
  const [saved, setSaved] = useState<SavedKey | null>(null);
  const [ending, setEnding] = useState<TicketStatus | null>(null);
  const assign = useTicketAction(
    (assignee: string | null) => api.assignTicket(ticket.id, assignee),
    "support.assigned",
  );
  const status = useTicketAction(
    (s: TicketStatus) => api.setStatus(ticket.id, s),
    "support.statusChanged",
  );
  const priority = useTicketAction(
    (p: TicketPriority) => api.setPriority(ticket.id, p),
    "support.priorityChanged",
  );
  // Each change saves at once, then says so politely (operations-11); a failure says why instead.
  const run = async (what: SavedKey, fn: () => Promise<unknown>) => {
    setError(null);
    setSaved(null);
    try {
      await fn();
      setSaved(what);
    } catch (e) {
      setError(mapSupportError(e));
    }
  };
  const changeStatus = (next: TicketStatus) => {
    if (ENDING.includes(next)) setEnding(next);
    else void run("status", () => status.mutateAsync(next));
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
      <div className="flex flex-wrap items-end gap-4">
        <Field label={t("controls.status")} className="w-full sm:w-56">
          {(c) => (
            <Select
              {...c}
              value={ticket.status}
              disabled={busy}
              onChange={(e) => changeStatus(e.target.value as TicketStatus)}
            >
              {TICKET_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("controls.priority")} className="w-full sm:w-40">
          {(c) => (
            <Select
              {...c}
              value={ticket.priority}
              disabled={busy}
              onChange={(e) =>
                void run("priority", () => priority.mutateAsync(e.target.value as TicketPriority))
              }
            >
              {TICKET_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {t(`priority.${p}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {/* Drawn at once (disabled until the staff list arrives), so the row does not grow and push the thread. */}
        {!staff.isError ? (
          <Field label={t("controls.assignTo")} className="w-full sm:w-56">
            {(c) => (
              <Select
                {...c}
                value={ticket.assigned_to ?? ""}
                disabled={busy || !staff.isSuccess}
                onChange={(e) =>
                  void run("assignee", () => assign.mutateAsync(e.target.value || null))
                }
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
              </Select>
            )}
          </Field>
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
              onClick={() => void run("assignee", () => assign.mutateAsync(null))}
            >
              {t("controls.unassign")}
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={busy || !me.data}
              onClick={() => void run("assignee", () => assign.mutateAsync(me.data ?? null))}
            >
              {t("controls.assignToMe")}
            </Button>
          )}
        </div>
      </div>
      <FormMessage>{saved ? t(`controls.saved.${saved}`) : null}</FormMessage>
      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(open) => !open && setEnding(null)}
        title={ending === "closed" ? t("controls.closeTitle") : t("controls.resolveTitle")}
        description={t("controls.endBody")}
        confirmLabel={
          ending === "closed" ? t("controls.closeConfirm") : t("controls.resolveConfirm")
        }
        cancelLabel={t("controls.keepOpen")}
        pending={status.isPending}
        onConfirm={() => {
          const next = ending;
          setEnding(null);
          if (next) void run("status", () => status.mutateAsync(next));
        }}
      />
    </Card>
  );
}

function Message({ m, urls }: { m: TicketMessage; urls?: string[] | undefined }) {
  const t = useTranslations("adminSupport");
  const locale = asLocale(useLocale());
  const internal = m.is_internal === true;
  return (
    <li>
      <Card className={cn("space-y-1 p-3", internal && "border-dashed bg-muted")}>
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {t.has(`author.${m.author_type}` as never)
            ? t(`author.${m.author_type}` as never)
            : t("author.system")}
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
        {urls && urls.length > 0 ? (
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
        ) : null}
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
  const post = useTicketAction(api.postMessage, (a) =>
    a.internal ? "support.noteAdded" : "support.replied",
  );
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
      <Checkbox
        label={t("thread.internalToggle")}
        checked={internal}
        onChange={(e) => setInternal(e.target.checked)}
      />
      <Button type="submit" disabled={post.isPending}>
        {post.isPending ? t("working") : internal ? t("thread.addNote") : t("thread.send")}
      </Button>
    </form>
  );
}

/** One ticket as a page: the ticket number and subject are the h1, the back link returns to the queue with its
 * filters, then the controls, the thread (internal notes marked) and the reply box. Every state (loading, error,
 * not found, no access) keeps one main landmark and one h1. */
export function TicketView({ ticketId }: { ticketId: string }) {
  const t = useTranslations("adminSupport");
  const locale = asLocale(useLocale());
  const category = useCategoryLabel();
  const q = useThread(ticketId);
  const pictures = useTicketPictures(ticketId);
  const showSkeleton = useDelayed(q.isPending);
  const backSearch = listSearchFor("/support");
  const back = (
    <AdminBack to="/support" search={backSearch}>
      {t("thread.back")}
    </AdminBack>
  );

  if (q.isError) {
    return (
      <AdminMain narrow>
        {back}
        {q.error.message === "not_found" ? (
          <DeskNotFound
            title={t("notFound")}
            hint={t("notFoundHint")}
            backTo="/support"
            backSearch={backSearch}
            backLabel={t("thread.back")}
            headingLevel={1}
          />
        ) : isForbidden(q.error) ? (
          <DeskForbidden headingLevel={1} />
        ) : (
          <DeskLoadError
            title={t("ticketErrorTitle")}
            headingLevel={1}
            onRetry={() => void q.refetch()}
            retrying={q.isRefetching}
          />
        )}
      </AdminMain>
    );
  }
  if (q.isPending) {
    return (
      <AdminPage
        narrow
        back={back}
        title={t("ticketLoadingTitle")}
        // Reserve the chips and the requester line the loaded ticket shows, so nothing below jumps.
        meta={<span aria-hidden="true" className="block h-7 w-48" />}
        description={<span aria-hidden="true" className="block h-6" />}
      >
        <div className="space-y-3" aria-busy="true">
          {showSkeleton ? (
            <>
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-40 w-full" />
            </>
          ) : (
            <div className="h-64" aria-hidden="true" />
          )}
        </div>
      </AdminPage>
    );
  }

  const pages = q.data.pages;
  const ticket = pages[0]!.ticket;
  const messages = pages.flatMap((p) => p.messages);
  const closed = ticket.status === "closed" || ticket.status === "resolved";

  return (
    <AdminPage
      narrow
      back={back}
      title={ticketTitle(ticket)}
      meta={
        <>
          <TicketPriorityChip priority={ticket.priority} />
          <TicketStatusChip status={ticket.status} />
        </>
      }
      description={
        <>
          {t(`requester.${ticket.requester_type === "seller" ? "seller" : "customer"}`)}
          {` · ${t("queue.category", { category: category(ticket.category) })}`}
          {` · ${t("queue.raised", { when: formatDateTime(ticket.created_at, locale) })}`}
        </>
      }
    >
      {ticket.order_id || ticket.first_response_due_at || ticket.resolve_due_at ? (
        <div className="space-y-1 text-sm">
          {ticket.order_id ? (
            <p>
              <Link
                to="/orders/$orderId"
                params={{ orderId: ticket.order_id }}
                className="inline-flex min-h-11 items-center text-primary underline"
              >
                {t("thread.orderLink", { orderNo: ticket.order_no ?? "" })}
              </Link>
            </p>
          ) : null}
          {ticket.first_response_due_at || ticket.resolve_due_at ? (
            <p className="text-muted-foreground">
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
        </div>
      ) : null}
      <Controls ticket={ticket} />
      <section aria-labelledby="ticket-thread-title" className="space-y-3">
        <h2 id="ticket-thread-title" className="text-lg font-semibold">
          {t("thread.title")}
        </h2>
        <ul className="space-y-3">
          {messages.map((m) => (
            <Message key={m.id} m={m} urls={pictures.data?.[m.id]} />
          ))}
        </ul>
        {q.hasNextPage ? (
          <div className="flex justify-center">
            <Button
              variant="outline"
              loading={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {q.isFetchingNextPage ? t("loadingMore") : t("thread.nextMessages")}
            </Button>
          </div>
        ) : null}
      </section>
      <ReplyBox ticketId={ticketId} closed={closed} />
    </AdminPage>
  );
}
