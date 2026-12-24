import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  FormMessage,
  Skeleton,
  StatusChip,
  Textarea,
  formatDateTime,
  humaniseCode,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useDuplicateGroups, useMarkDuplicate } from "./hooks";
import type { DuplicateGroup } from "./schema";

const REASON_MIN = 5;

function errorKey(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (m === "forbidden" || m === "not_authenticated") return "forbidden";
  if (m === "maker_checker") return "makerChecker";
  if (m === "stale_version") return "stale";
  if (m === "invalid_state") return "invalidState";
  if (m === "titles_differ" || m === "different_shop") return "titlesDiffer";
  if (m === "invalid_input") return "invalid";
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}

function GroupCard({ group }: { group: DuplicateGroup }) {
  const t = useTranslations("wave3AdminCatalog");
  const o = useTranslations("orders");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const mark = useMarkDuplicate();
  const [kept, setKept] = useState(group.products[0]?.product_id ?? "");
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const status = (s: string) =>
    o.has(`status.product.${s}` as never) ? o(`status.product.${s}` as never) : humaniseCode(s);
  const others = group.products.filter((p) => p.product_id !== kept);
  const ask = () => {
    if (reason.trim().length < REASON_MIN) {
      setMissing(true);
      return;
    }
    setMissing(false);
    setConfirming(true);
  };
  const send = async () => {
    for (const p of others) {
      await mark.mutateAsync({
        duplicateId: p.product_id,
        keptId: kept,
        reason,
        expectedVersion: p.version,
      });
    }
    setConfirming(false);
    setReason("");
  };
  const keptTitle = group.products.find((p) => p.product_id === kept)?.title ?? "";
  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-base font-semibold">
        {group.seller.display_name}
        <span className="ml-2 font-normal text-muted-foreground">
          {t("duplicates.count", { count: group.products.length })}
        </span>
      </h3>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("duplicates.keepLegend")}</legend>
        {group.products.map((p) => (
          <label
            key={p.product_id}
            className="flex min-h-11 flex-wrap items-center gap-3 rounded-md border p-2"
          >
            <input
              type="radio"
              name={`keep-${group.seller.id}-${group.title}`}
              checked={kept === p.product_id}
              onChange={() => setKept(p.product_id)}
              className="size-5"
            />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{p.title}</span>
              <span className="block text-xs text-muted-foreground">
                {t("duplicates.added", { date: formatDateTime(p.created_at, locale) })}
              </span>
            </span>
            <StatusChip machine="product" status={p.status} label={status(p.status)} />
            <Link
              to="/moderation/$productId"
              params={{ productId: p.product_id }}
              className="inline-flex min-h-11 items-center text-sm underline underline-offset-2"
            >
              {t("duplicates.open")}
            </Link>
          </label>
        ))}
      </fieldset>
      <Field
        label={t("duplicates.reason")}
        hint={t("duplicates.reasonHint", { min: REASON_MIN })}
        error={missing ? t("duplicates.reasonRequired", { min: REASON_MIN }) : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            className="min-h-20"
            maxLength={2000}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (e.target.value.trim().length >= REASON_MIN) setMissing(false);
            }}
          />
        )}
      </Field>
      {!confirming && mark.error ? (
        <FormMessage tone="error">
          {t(`duplicates.errors.${errorKey(mark.error)}` as never)}
        </FormMessage>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => (open ? ask() : setConfirming(false))}
        trigger={
          <Button variant="destructive" size="lg" disabled={mark.isPending}>
            {t("duplicates.action", { count: others.length })}
          </Button>
        }
        title={t("duplicates.confirmTitle", { count: others.length })}
        description={t("duplicates.confirmBody", { title: keptTitle })}
        confirmLabel={t("duplicates.action", { count: others.length })}
        pendingLabel={t("duplicates.working")}
        cancelLabel={t("duplicates.cancel")}
        tone="destructive"
        onConfirm={send}
        error={mark.error ? t(`duplicates.errors.${errorKey(mark.error)}` as never) : null}
      >
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {others.map((p) => (
            <li key={p.product_id}>{p.title}</li>
          ))}
        </ul>
      </ConfirmDialog>
    </Card>
  );
}

/** Products of one shop with the same title once case, punctuation and spaces are ignored (migration 0253). */
export function DuplicatesView() {
  const t = useTranslations("wave3AdminCatalog");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useDuplicateGroups();
  if (q.isError)
    return (
      <DeskQueryError
        error={q.error}
        title={t("duplicates.errorTitle")}
        onRetry={() => void q.refetch()}
        retrying={q.isRefetching}
      />
    );
  if (q.isPending)
    return (
      <div aria-busy="true" className="space-y-2">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  const d = q.data;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("duplicates.explain")}</p>
      {d.truncated ? (
        <Alert variant="info">{t("duplicates.truncated", { count: d.total_groups })}</Alert>
      ) : null}
      {d.groups.length === 0 ? (
        <EmptyState title={t("duplicates.empty")} hint={t("duplicates.emptyHint")} />
      ) : (
        <ul className="space-y-3">
          {d.groups.map((g) => (
            <li key={`${g.seller.id}:${g.title}`}>
              <GroupCard group={g} />
            </li>
          ))}
        </ul>
      )}
      {d.recent.length > 0 ? (
        <section className="space-y-2" aria-label={t("duplicates.recent")}>
          <h3 className="text-base font-semibold">{t("duplicates.recent")}</h3>
          <ul className="space-y-1 text-sm">
            {d.recent.map((r) => (
              <li key={r.duplicate_id} className="rounded-md border p-2">
                {t("duplicates.recentLine", {
                  title: r.duplicate_title,
                  kept: r.kept_title,
                  date: formatDateTime(r.marked_at, locale),
                })}
                <span className="block text-muted-foreground">{r.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
