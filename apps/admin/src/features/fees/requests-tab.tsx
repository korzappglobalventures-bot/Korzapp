import {
  Alert,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  EmptyState,
  Field,
  Skeleton,
  Textarea,
  inputClassName,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { bpsToPercent } from "./helpers";
import { useDecideRequest, usePermission, useSellerRequests } from "./hooks";
import { PanelHeading, useDate, useErrorText } from "./parts";
import type { SellerRequest } from "./schema";

function RequestDialog({
  request,
  decision,
  onClose,
}: {
  request: SellerRequest;
  decision: "approve" | "reject";
  onClose: () => void;
}) {
  const t = useTranslations("adminFees");
  const errorText = useErrorText();
  const decide = useDecideRequest();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reject = decision === "reject";
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t(reject ? "requests.rejectTitle" : "requests.approveTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(reject ? "requests.rejectBody" : "requests.approveBody", {
              product: request.product_title ?? t("unknownTarget"),
              rate: bpsToPercent(request.proposed_bps),
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Field
          label={t("reasonLabel")}
          hint={t(reject ? "reasonHintRequired" : "reasonHintOptional")}
          required={reject}
        >
          {(c) => <Textarea {...c} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        {error ? <Alert variant="error">{errorText(error)}</Alert> : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={decide.isPending}
            onClick={(e) => {
              e.preventDefault();
              const text = reason.trim();
              if (reject && (text.length < 3 || text.length > 500)) {
                return setError("reason_required");
              }
              if (text.length > 500) return setError("invalid_input");
              decide.mutate(
                { id: request.id, decision, reason: text === "" ? null : text },
                { onSuccess: onClose, onError: (err) => setError(err.message) },
              );
            }}
          >
            {t(reject ? "requests.reject" : "requests.approve")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function RequestsTab({ focus }: { focus: boolean }) {
  const t = useTranslations("adminFees");
  const date = useDate();
  const canApprove = usePermission("fees.approve");
  const [status, setStatus] = useState("pending");
  const q = useSellerRequests(status);
  const [dialog, setDialog] = useState<{
    r: SellerRequest;
    decision: "approve" | "reject";
  } | null>(null);
  const items = q.data ?? [];
  return (
    <section aria-labelledby="fees-requests" className="space-y-3">
      <PanelHeading id="fees-requests" focus={focus}>
        {t("requests.heading")}
      </PanelHeading>
      <p className="text-sm text-muted-foreground">{t("requests.hint")}</p>
      <Field label={t("approvals.statusLabel")}>
        {(c) => (
          <select
            {...c}
            className={inputClassName}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {(["pending", "approved", "rejected", "withdrawn", "all"] as const).map((s) => (
              <option key={s} value={s}>
                {t(`approvals.statusOption.${s}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      {q.isPending ? <Skeleton className="h-16 w-full" /> : null}
      {q.isError ? (
        <Alert variant="error">
          {q.error.message === "forbidden" ? t("error.forbidden") : t("error.unknown")}
        </Alert>
      ) : null}
      {q.data && items.length === 0 ? <EmptyState title={t("requests.empty")} /> : null}
      <ul className="space-y-2">
        {items.map((r) => {
          const moved = r.rate_now_bps !== null && r.rate_now_bps <= r.proposed_bps;
          return (
            <li key={r.id}>
              <Card className="space-y-2 p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="font-medium">{r.product_title ?? t("unknownTarget")}</p>
                    <p className="text-muted-foreground">
                      {t("requests.seller", { seller: r.seller_name ?? t("unknownTarget") })}
                    </p>
                    <p className="tabular-nums">
                      {t("requests.change", {
                        from: bpsToPercent(r.current_bps),
                        to: bpsToPercent(r.proposed_bps),
                      })}
                    </p>
                    <p className="tabular-nums">
                      {r.rate_now_bps === null
                        ? t("requests.nowUnknown")
                        : t("requests.now", { rate: bpsToPercent(r.rate_now_bps) })}
                    </p>
                    <p className="text-muted-foreground">
                      {t("requests.asked", { date: date(r.created_at) })}
                      {r.status !== "pending" ? ` · ${t(`status.${r.status}`)}` : ""}
                    </p>
                    {r.reason ? (
                      <p className="text-muted-foreground">
                        {t("approvals.reasonLine", { reason: r.reason })}
                      </p>
                    ) : null}
                    {r.decision_reason ? (
                      <p className="text-muted-foreground">
                        {t("approvals.decisionLine", { reason: r.decision_reason })}
                      </p>
                    ) : null}
                  </div>
                  {r.status === "pending" && canApprove.data ? (
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => setDialog({ r, decision: "approve" })}>
                        {t("requests.approve")}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => setDialog({ r, decision: "reject" })}
                      >
                        {t("requests.reject")}
                      </Button>
                    </div>
                  ) : null}
                </div>
                {r.status === "pending" && moved ? (
                  <Alert variant="info">{t("requests.moved")}</Alert>
                ) : null}
                {r.status === "pending" && canApprove.data === false ? (
                  <p className="text-muted-foreground">{t("approvals.noApprovePermission")}</p>
                ) : null}
              </Card>
            </li>
          );
        })}
      </ul>
      {dialog ? (
        <RequestDialog
          request={dialog.r}
          decision={dialog.decision}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </section>
  );
}
