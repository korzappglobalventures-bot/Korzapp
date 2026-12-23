import {
  buttonVariants,
  Button,
  Card,
  EmptyState,
  Field,
  PaginationNav,
  Select,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Skeleton,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { offsetForPage, type AuditSearch } from "./filters";
import {
  auditActionLabel,
  auditTargetTypeLabel,
  shortId,
  useAuditActorRoleLabel,
  useAuditLog,
  useAuditLogFilters,
} from "./hooks";
import type { AuditLogItem } from "./schema";

/** "Seller · 0000…0001" in a list; "—" when the entry has no target. */
function targetText(type: string | null, id: string | null): string {
  if (!type && !id) return "—";
  return [type ? auditTargetTypeLabel(type) : null, id ? shortId(id) : null]
    .filter(Boolean)
    .join(" · ");
}

/** Builds a `/audit` search object for a Link/navigate call, carrying the current filters
 * forward and omitting any key whose value is undefined (exactOptionalPropertyTypes forbids
 * assigning `key: undefined` to an optional field, same convention as ../sellers/sellers-view.tsx). */
function auditSearch(
  search: AuditSearch,
  overrides: {
    actorRole?: string | undefined;
    action?: string | undefined;
    targetType?: string | undefined;
    page?: number;
  } = {},
): AuditSearch {
  const actorRole = "actorRole" in overrides ? overrides.actorRole : search.actorRole;
  const action = "action" in overrides ? overrides.action : search.action;
  const targetType = "targetType" in overrides ? overrides.targetType : search.targetType;
  const page = overrides.page;
  const result: AuditSearch = {};
  if (actorRole) result.actorRole = actorRole;
  if (action) result.action = action;
  if (targetType) result.targetType = targetType;
  if (page && page > 1) result.page = page;
  return result;
}

function FiltersForm({ search }: { search: AuditSearch }) {
  const t = useTranslations("adminAudit");
  const navigate = useNavigate();
  const actorRoleLabel = useAuditActorRoleLabel();
  const filtersQuery = useAuditLogFilters();
  const actorRoles = filtersQuery.data?.actor_roles ?? [];
  const actions = filtersQuery.data?.actions ?? [];
  const targetTypes = filtersQuery.data?.target_types ?? [];

  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const actorRole = String(data.get("actorRole") ?? "") || undefined;
        const action = String(data.get("action") ?? "") || undefined;
        const targetType = String(data.get("targetType") ?? "") || undefined;
        void navigate({
          to: "/audit",
          search: auditSearch(search, { actorRole, action, targetType }),
        });
      }}
    >
      <Field label={t("filters.actorRole")}>
        {(c) => (
          <Select
            {...c}
            name="actorRole"
            defaultValue={search.actorRole ?? ""}
            wrapperClassName="min-w-48"
          >
            <option value="">{t("filters.all")}</option>
            {actorRoles.map((r) => (
              <option key={r} value={r}>
                {actorRoleLabel(r)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("filters.action")}>
        {(c) => (
          <Select
            {...c}
            name="action"
            defaultValue={search.action ?? ""}
            wrapperClassName="min-w-48"
          >
            <option value="">{t("filters.all")}</option>
            {actions.map((a) => (
              <option key={a} value={a}>
                {auditActionLabel(a)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("filters.targetType")}>
        {(c) => (
          <Select
            {...c}
            name="targetType"
            defaultValue={search.targetType ?? ""}
            wrapperClassName="min-w-48"
          >
            <option value="">{t("filters.all")}</option>
            {targetTypes.map((tt) => (
              <option key={tt} value={tt}>
                {auditTargetTypeLabel(tt)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <button type="submit" className={buttonVariants({ variant: "outline" })}>
        {t("filters.apply")}
      </button>
    </form>
  );
}

function DiffBlock({
  before,
  after,
}: {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}) {
  const t = useTranslations("adminAudit");
  const show = (v: Record<string, unknown>) =>
    Object.keys(v).length > 0 ? JSON.stringify(v, null, 2) : t("detail.none");
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <p className="text-sm font-medium text-muted-foreground">{t("detail.before")}</p>
        <pre className="overflow-x-auto rounded-md border border-border bg-muted/40 p-2 text-xs">
          {show(before)}
        </pre>
      </div>
      <div>
        <p className="text-sm font-medium text-muted-foreground">{t("detail.after")}</p>
        <pre className="overflow-x-auto rounded-md border border-border bg-muted/40 p-2 text-xs">
          {show(after)}
        </pre>
      </div>
    </div>
  );
}

/** The full id with a copy button: the list shows it shortened. */
function FullId({ id }: { id: string }) {
  const t = useTranslations("adminAudit");
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="break-all font-mono text-xs">{id}</span>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          void navigator.clipboard?.writeText(id).then(() => setCopied(true));
        }}
      >
        {copied ? t("detail.copied") : t("detail.copyId")}
      </Button>
    </span>
  );
}

function DetailSheet({ entry, onClose }: { entry: AuditLogItem | null; onClose: () => void }) {
  const t = useTranslations("adminAudit");
  const locale = useLocale() as "en" | "hi";
  const actorRoleLabel = useAuditActorRoleLabel();
  return (
    <Sheet open={entry !== null} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{entry ? auditActionLabel(entry.action) : t("detail.heading")}</SheetTitle>
          <SheetDescription>{t("detail.description")}</SheetDescription>
        </SheetHeader>
        {entry ? (
          <div className="space-y-4">
            <Card className="space-y-1 p-3 text-sm">
              <p>
                {t("detail.atLabel")}:{" "}
                <span className="tabular-nums">{formatDateTime(entry.at, locale)}</span>
              </p>
              <p>
                {t("detail.actorLabel")}:{" "}
                {entry.actor_role ? actorRoleLabel(entry.actor_role) : t("detail.none")}
                {entry.reason ? ` — ${entry.reason}` : ""}
              </p>
              <p>
                {t("detail.actionLabel")}: <span className="font-mono text-xs">{entry.action}</span>
              </p>
              <p>
                {t("detail.targetLabel")}:{" "}
                {entry.target_type ? auditTargetTypeLabel(entry.target_type) : "—"}
              </p>
              {entry.target_id ? (
                <p>
                  {t("detail.targetIdLabel")}: <FullId id={entry.target_id} />
                </p>
              ) : null}
              {entry.request_id ? (
                <p className="tabular-nums text-muted-foreground">
                  {t("detail.requestIdLabel")}: {entry.request_id}
                </p>
              ) : null}
              {entry.row_hash ? (
                <p className="tabular-nums text-muted-foreground">
                  {t("detail.rowHashLabel")}: {entry.row_hash}
                </p>
              ) : null}
            </Card>
            <DiffBlock before={entry.before} after={entry.after} />
          </div>
        ) : null}
        <SheetFooter>
          <button
            type="button"
            className={buttonVariants({ variant: "outline" })}
            onClick={onClose}
          >
            {t("detail.close")}
          </button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function Rows({ items, onOpen }: { items: AuditLogItem[]; onOpen: (row: AuditLogItem) => void }) {
  const t = useTranslations("adminAudit");
  const locale = useLocale() as "en" | "hi";
  const actorRoleLabel = useAuditActorRoleLabel();
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.at")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.actorRole")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.action")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.target")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.detail")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                  {formatDateTime(r.at, locale)}
                </th>
                <td className="px-3 py-2">{r.actor_role ? actorRoleLabel(r.actor_role) : "—"}</td>
                <td className="px-3 py-2">{auditActionLabel(r.action)}</td>
                <td className="px-3 py-2 tabular-nums">{targetText(r.target_type, r.target_id)}</td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onOpen(r)}
                    className="inline-flex min-h-11 items-center rounded-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {t("viewDetail")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((r) => (
          <li key={r.id}>
            <Card className="space-y-1 p-3 text-sm">
              <p className="font-medium">{auditActionLabel(r.action)}</p>
              <p className="text-muted-foreground">
                {r.actor_role ? actorRoleLabel(r.actor_role) : "—"} ·{" "}
                {targetText(r.target_type, r.target_id)}
              </p>
              <p className="text-muted-foreground tabular-nums">{formatDateTime(r.at, locale)}</p>
              <button
                type="button"
                onClick={() => onOpen(r)}
                className="min-h-11 content-center font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {t("viewDetail")}
              </button>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

export function AuditView({ search }: { search: AuditSearch }) {
  const t = useTranslations("adminAudit");
  const page = search.page ?? 1;
  const offset = offsetForPage(page);
  const q = useAuditLog(search);
  const showSkeleton = useDelayed(q.isPending);
  const [openRow, setOpenRow] = useState<AuditLogItem | null>(null);

  const filtered = Boolean(search.actorRole || search.action || search.targetType);
  let body;
  if (q.isError) {
    body = (
      <DeskQueryError
        error={q.error}
        title={t("errorTitle")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  } else if (q.isPending) {
    body = (
      <div aria-hidden="true" className={cn("space-y-2", !showSkeleton && "invisible")}>
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  } else if (q.data.items.length === 0) {
    body = (
      <Card>
        <EmptyState
          className="py-8"
          title={filtered ? t("empty") : t("emptyAll")}
          hint={filtered ? t("emptyHint") : t("emptyAllHint")}
          secondaryAction={
            filtered ? (
              <Link to="/audit" search={{}} className={buttonVariants({ variant: "outline" })}>
                {t("clearFilters")}
              </Link>
            ) : undefined
          }
        />
      </Card>
    );
  } else {
    const { total, items } = q.data;
    const hasPrev = page > 1;
    const hasNext = offset + items.length < total;
    const btn = (off: boolean) =>
      cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11", off && "invisible");
    body = (
      <>
        <Rows items={items} onOpen={setOpenRow} />
        <PaginationNav
          label={t("pager.label")}
          prev={{ href: "#", label: t("pager.previous") }}
          next={{ href: "#", label: t("pager.next") }}
          status={t("showing", { shown: offset + items.length, total })}
          renderLink={({ side }) =>
            side === "prev" ? (
              <Link
                to="/audit"
                search={auditSearch(search, { page: page - 1 })}
                rel="prev"
                className={btn(!hasPrev)}
                aria-hidden={!hasPrev}
                tabIndex={hasPrev ? undefined : -1}
              >
                {t("pager.previous")}
              </Link>
            ) : (
              <Link
                to="/audit"
                search={auditSearch(search, { page: page + 1 })}
                rel="next"
                className={btn(!hasNext)}
                aria-hidden={!hasNext}
                tabIndex={hasNext ? undefined : -1}
              >
                {t("pager.next")}
              </Link>
            )
          }
        />
      </>
    );
  }

  return (
    <div className="space-y-4">
      <FiltersForm search={search} />
      <div aria-live="polite" aria-busy={q.isFetching} className="space-y-4">
        {q.isPending ? <p className="sr-only">{t("loading")}</p> : null}
        {body}
      </div>
      <DetailSheet entry={openRow} onClose={() => setOpenRow(null)} />
    </div>
  );
}
