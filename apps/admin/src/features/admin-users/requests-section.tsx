import { Alert, Button, Card, EmptyState, Skeleton } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { ReasonDialog, SectionHeading, pillClass, useStaffText } from "./common";
import { useCancelRequest, useDecideRequest, useRequests, useRoles } from "./hooks";
import type { StaffRequest } from "./schema";

type Pending = { q: StaffRequest; decision: "approve" | "reject" };

/** Requests that wait for a second person. Whoever asked, and whoever the request is about, can never decide it. */
export function RequestsSection() {
  const t = useTranslations("adminAdminUsers");
  const text = useStaffText();
  const [view, setView] = useState<"open" | "closed">("open");
  const list = useRequests(view);
  const roles = useRoles();
  const decide = useDecideRequest();
  const cancel = useCancelRequest();
  const [pending, setPending] = useState<Pending | null>(null);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section className="space-y-3">
      <SectionHeading>{t("requests.heading")}</SectionHeading>
      <p className="text-sm text-muted-foreground">{t("requests.intro")}</p>
      <div role="tablist" aria-label={t("requests.viewLabel")} className="flex gap-2">
        {(["open", "closed"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={pillClass(view === v)}
          >
            {t(`requests.view.${v}`)}
          </button>
        ))}
      </div>
      {list.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {list.isError ? <Alert variant="error">{text.error(list.error)}</Alert> : null}
      {cancel.error ? <Alert variant="error">{text.error(cancel.error)}</Alert> : null}
      {list.data && items.length === 0 ? <EmptyState title={t("requests.empty")} /> : null}
      <ul className="space-y-2">
        {items.map((q) => (
          <li key={q.id}>
            <Card className="space-y-2 p-3 text-sm">
              <p className="font-medium">
                {t(`kind.${q.kind}`)} · {text.role(q.role_code)}
              </p>
              <p>
                {text.person(q.target)}{" "}
                <span className="text-muted-foreground">{q.target.masked_phone}</span>
              </p>
              <p className="text-muted-foreground">
                {t("requests.by", { name: text.person(q.requested_by) })} ·{" "}
                {text.date(q.requested_at)} · {t(`requestStatus.${q.status}`)}
                {q.status === "requested"
                  ? ` · ${t("requests.until", { date: text.date(q.expires_at) })}`
                  : ""}
              </p>
              {q.reason ? <p>{q.reason}</p> : null}
              {q.decision_reason ? (
                <p className="text-muted-foreground">{q.decision_reason}</p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {q.can_decide ? (
                  <>
                    <Button size="sm" onClick={() => setPending({ q, decision: "approve" })}>
                      {t("requests.approve")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setPending({ q, decision: "reject" })}
                    >
                      {t("requests.reject")}
                    </Button>
                  </>
                ) : null}
                {q.can_cancel ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={cancel.isPending}
                    onClick={() =>
                      cancel.mutate({
                        id: q.id,
                        expectedVersion: q.version,
                        idempotencyKey: crypto.randomUUID(),
                      })
                    }
                  >
                    {t("requests.cancel")}
                  </Button>
                ) : null}
                {q.status === "requested" && !q.can_decide && !q.can_cancel ? (
                  <span className="text-xs text-muted-foreground">
                    {t("requests.cannotDecide")}
                  </span>
                ) : null}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {list.hasNextPage ? (
        <Button
          variant="outline"
          onClick={() => void list.fetchNextPage()}
          disabled={list.isFetchingNextPage}
        >
          {t("loadMore")}
        </Button>
      ) : null}
      <ReasonDialog
        open={pending !== null}
        title={pending ? t(`requests.dialog.${pending.decision}`) : ""}
        description={
          pending
            ? `${t(`kind.${pending.q.kind}`)} · ${text.role(pending.q.role_code)} · ${text.person(pending.q.target)}`
            : undefined
        }
        extra={
          pending?.decision === "approve" && pending.q.kind === "grant" ? (
            <Alert variant="info">
              {t("requests.outOfBand", { days: roles.data?.invite_expiry_days ?? 3 })}
            </Alert>
          ) : null
        }
        reasonRequired={pending?.decision === "reject"}
        confirmLabel={
          pending?.decision === "approve" ? t("requests.approve") : t("requests.reject")
        }
        pending={decide.isPending}
        error={decide.error ? text.error(decide.error) : null}
        onCancel={() => {
          setPending(null);
          decide.reset();
        }}
        onConfirm={(reason, idempotencyKey) => {
          if (!pending) return;
          decide.mutate(
            {
              id: pending.q.id,
              decision: pending.decision,
              reason,
              expectedVersion: pending.q.version,
              idempotencyKey,
            },
            { onSuccess: () => setPending(null) },
          );
        }}
      />
    </section>
  );
}
