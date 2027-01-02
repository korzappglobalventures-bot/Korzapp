import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Skeleton,
  StatusChip,
  humaniseCode,
  navIcons,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { ReasonDialog, SectionHeading, useStaffText } from "./common";
import { useChangeAccess, useStaff, useStaffDetail } from "./hooks";
import { RequestAccessDialog } from "./request-access-dialog";
import type { RoleRow, StaffItem } from "./schema";
import { useReturnFocus } from "../shell/use-return-focus";

type Action = { kind: "suspend" | "restore" | "remove"; userId: string; row: RoleRow };

function RoleChip({ row }: { row: RoleRow }) {
  const t = useTranslations("adminAdminUsers");
  const text = useStaffText();
  const label =
    row.status === "invited" && row.invite_expired
      ? t("staffStatus.invite_expired")
      : t(`staffStatus.${row.status}`);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span>{text.role(row.role_code)}</span>
      <StatusChip machine="staff_membership" status={row.status} label={label} />
      {row.source === "legacy" ? (
        <span className="text-xs text-muted-foreground">{t("staff.legacy")}</span>
      ) : null}
    </span>
  );
}

/** One person: roles with their status, who granted them, the requests and the recent changes. Opening it writes an audit row. */
function DetailDialog({ userId, onClose }: { userId: string | null; onClose: () => void }) {
  const t = useTranslations("adminAdminUsers");
  const text = useStaffText();
  const detail = useStaffDetail(userId);
  const change = useChangeAccess();
  const focus = useReturnFocus();
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState<"executed" | "needs_second" | null>(null);

  const rows = detail.data?.roles ?? [];
  const run = (reason: string | null, idempotencyKey: string) => {
    if (!action || !reason) return;
    const { row } = action;
    const done = (r: { executed: boolean }) => {
      setNotice(r.executed ? "executed" : "needs_second");
      setAction(null);
    };
    if (action.kind === "remove") {
      change.mutate(
        {
          kind: "remove",
          membershipId: row.source === "membership" ? row.id : null,
          legacyId: row.source === "legacy" ? Number(row.id) : null,
          reason,
          expectedVersion: row.source === "membership" ? row.version : null,
          idempotencyKey,
        },
        { onSuccess: done },
      );
    } else {
      change.mutate(
        {
          kind: action.kind,
          membershipId: row.id,
          reason,
          expectedVersion: row.version,
          idempotencyKey,
        },
        { onSuccess: done },
      );
    }
  };

  return (
    <>
      <Dialog
        open={userId !== null}
        onOpenChange={(next) => (next ? undefined : (setNotice(null), onClose()))}
      >
        <DialogContent {...focus} className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{detail.data ? text.person(detail.data) : t("detail.title")}</DialogTitle>
            <DialogDescription>{detail.data?.masked_phone ?? ""}</DialogDescription>
          </DialogHeader>
          {detail.isPending ? <Skeleton className="h-24 w-full" /> : null}
          {detail.isError ? (
            <DeskQueryError
              error={detail.error}
              title={t("detail.loadError")}
              headingLevel={3}
              onRetry={() => void detail.refetch()}
              retrying={detail.isFetching}
            />
          ) : null}
          {notice ? (
            <Alert variant="success">
              {notice === "executed" ? t("detail.executed") : t("detail.needsSecond")}
            </Alert>
          ) : null}
          {detail.data ? (
            <div className="space-y-4 text-sm">
              {hasNoProfile(detail.data.profile_status) ? (
                <p className="text-muted-foreground">{t("staff.noProfile")}</p>
              ) : null}
              <p>
                {t("staff.columns.mfa")}:{" "}
                <strong>{detail.data.mfa_verified ? t("staff.mfaYes") : t("staff.mfaNo")}</strong>
                {!detail.data.can_enrol ? (
                  <span className="block text-muted-foreground">{t("detail.cannotEnrol")}</span>
                ) : null}
              </p>
              <section className="space-y-2">
                <h3 className="font-medium">{t("detail.roles")}</h3>
                <ul className="space-y-2">
                  {rows.map((row) => (
                    <li
                      key={`${row.source}-${row.id}`}
                      className="rounded-md border border-border p-2"
                    >
                      <RoleChip row={row} />
                      <p className="text-xs text-muted-foreground">
                        {t("detail.grantedAt", { date: text.date(row.granted_at) })}
                        {row.granted_by
                          ? ` · ${t("detail.grantedBy", { name: text.person(row.granted_by) })}`
                          : ""}
                        {row.status === "invited" && row.invite_expires_at
                          ? ` · ${t("detail.inviteUntil", { date: text.date(row.invite_expires_at) })}`
                          : ""}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-2">
                        {row.source === "membership" && row.status === "active" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setAction({ kind: "suspend", userId: detail.data.user_id, row })
                            }
                          >
                            {t("actions.suspend")}
                          </Button>
                        ) : null}
                        {row.source === "membership" && row.status === "suspended" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setAction({ kind: "restore", userId: detail.data.user_id, row })
                            }
                          >
                            {t("actions.restore")}
                          </Button>
                        ) : null}
                        {row.status !== "removed" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setAction({ kind: "remove", userId: detail.data.user_id, row })
                            }
                          >
                            {t("actions.remove")}
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
              {detail.data.requests.length > 0 ? (
                <section className="space-y-1">
                  <h3 className="font-medium">{t("detail.requests")}</h3>
                  <ul className="space-y-1 text-muted-foreground">
                    {detail.data.requests.map((q) => (
                      <li key={q.id}>
                        {t(`kind.${q.kind}`)} · {text.role(q.role_code)} ·{" "}
                        {t(`requestStatus.${q.status}`)}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {detail.data.history.length > 0 ? (
                <section className="space-y-1">
                  <h3 className="font-medium">{t("detail.history")}</h3>
                  <ul className="space-y-1 text-muted-foreground">
                    {detail.data.history.map((h, i) => (
                      <li key={i}>
                        {text.date(h.at)} ·{" "}
                        {t.has(`audit.${h.action}` as never)
                          ? t(`audit.${h.action}` as never)
                          : humaniseCode(h.action)}
                        {h.role_code ? ` · ${text.role(h.role_code)}` : ""} · {text.person(h.actor)}
                        {h.reason ? ` — ${h.reason}` : ""}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              <p className="text-muted-foreground">{t("detail.removalNote")}</p>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      <ReasonDialog
        open={action !== null}
        title={action ? t(`confirm.${action.kind}.title`) : ""}
        description={
          action
            ? t(`confirm.${action.kind}.body`, { role: text.role(action.row.role_code) })
            : undefined
        }
        reasonRequired
        confirmLabel={action ? t(`confirm.${action.kind}.action`) : ""}
        tone={action && action.kind !== "restore" ? "destructive" : "default"}
        pending={change.isPending}
        error={change.error ? text.error(change.error) : null}
        onCancel={() => {
          setAction(null);
          change.reset();
        }}
        onConfirm={run}
      />
    </>
  );
}

/** 0305 sends `no_profile`; a database older than that sends null. Both mean there is no profile row. */
const hasNoProfile = (status: string | null) => status === null || status === "no_profile";

function PersonRow({ item, onOpen }: { item: StaffItem; onOpen: () => void }) {
  const t = useTranslations("adminAdminUsers");
  const text = useStaffText();
  return (
    <tr className="border-b border-border last:border-0">
      <th scope="row" className="px-3 py-2 text-left font-medium">
        {text.person(item)}
        <span className="block text-xs font-normal text-muted-foreground">{item.masked_phone}</span>
        {hasNoProfile(item.profile_status) ? (
          <span className="block text-xs font-normal text-muted-foreground">
            {t("staff.noProfile")}
          </span>
        ) : null}
      </th>
      <td className="px-3 py-2">
        <ul className="space-y-1">
          {item.roles.map((r) => (
            <li key={`${r.source}-${r.id}`}>
              <RoleChip row={r} />
            </li>
          ))}
        </ul>
      </td>
      <td className="px-3 py-2">
        {item.mfa_verified ? t("staff.mfaYes") : t("staff.mfaNo")}
        {item.open_request ? (
          <span className="block text-xs text-muted-foreground">{t("staff.openRequest")}</span>
        ) : null}
      </td>
      <td className="px-3 py-2">
        <Button size="sm" variant="outline" onClick={onOpen}>
          {t("staff.open")}
        </Button>
      </td>
    </tr>
  );
}

export function StaffSection() {
  const t = useTranslations("adminAdminUsers");
  const staff = useStaff();
  const [requestOpen, setRequestOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const items = staff.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading>{t("staff.heading")}</SectionHeading>
        <Button onClick={() => setRequestOpen(true)}>{t("staff.requestAccess")}</Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("staff.intro")}</p>
      {staff.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {staff.isError ? (
        <DeskQueryError
          error={staff.error}
          title={t("staff.loadError")}
          onRetry={() => void staff.refetch()}
          retrying={staff.isFetching}
        />
      ) : null}
      {staff.data && items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<navIcons.staff />}
            title={t("staff.empty")}
            hint={t("staff.emptyHint")}
            className="py-8"
          />
        </Card>
      ) : null}
      {items.length > 0 ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("staff.tableLabel")}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("staff.columns.name")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("staff.columns.roles")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("staff.columns.mfa")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  <span className="sr-only">{t("staff.columns.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <PersonRow key={item.user_id} item={item} onOpen={() => setOpenId(item.user_id)} />
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {staff.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            onClick={() => void staff.fetchNextPage()}
            loading={staff.isFetchingNextPage}
          >
            {t("loadMore")}
          </Button>
        </div>
      ) : null}
      <RequestAccessDialog open={requestOpen} onClose={() => setRequestOpen(false)} />
      <DetailDialog userId={openId} onClose={() => setOpenId(null)} />
    </section>
  );
}
