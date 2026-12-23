import { Button, Card, ConfirmDialog, Field, Textarea } from "@korza/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { removeSeller, type RemovalKind } from "./api";

const CLOSABLE = ["approved", "live", "warned", "on_hold", "suspended"];
const KNOWN = [
  "forbidden",
  "has_history",
  "invalid_state",
  "maker_checker",
  "not_found",
  "reason_required",
];
const KINDS: RemovalKind[] = ["close", "delete"];

/**
 * Close or delete one seller (migration 0176). Close keeps every record and hides the shop; delete is only for a seller with no history, which the
 * database checks. Both need a reason and a second click in a red confirmation (wave 1 T2): the triggers are outline buttons, red only in the
 * dialog. When the page already shows history (products, orders, tickets, grievances), Delete is disabled with the reason (people-catalog-7).
 */
export function SellerRemoval({
  sellerId,
  name,
  status,
  hasHistory = false,
  onDone,
}: {
  sellerId: string;
  name: string;
  status: string;
  /** The page's counts show a product, an order, a ticket or a grievance: the database would refuse a delete. */
  hasHistory?: boolean;
  onDone: (kind: RemovalKind) => void;
}) {
  const t = useTranslations("adminSellers");
  const qc = useQueryClient();
  const [asking, setAsking] = useState<RemovalKind | null>(null);
  const [reason, setReason] = useState("");
  const [bad, setBad] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const act = useMutation({
    mutationFn: removeSeller,
    onSuccess: async (_, args) => {
      await qc.invalidateQueries({ queryKey: ["admin-sellers"] });
      onDone(args.kind);
    },
  });
  const code = act.error?.message ?? "";
  const open = (kind: RemovalKind) => {
    act.reset();
    setReason("");
    setBad(false);
    setAsking(kind);
  };
  const confirm = (kind: RemovalKind) => {
    if (reason.trim().length < 3) {
      setBad(true);
      reasonRef.current?.focus();
      return; // nothing returned: the dialog stays open
    }
    return act.mutateAsync({
      kind,
      sellerId,
      reason: reason.trim(),
      key: `${kind}-${sellerId}-${crypto.randomUUID()}`,
    });
  };
  const deleteBlocked = hasHistory;
  const shown = KINDS.filter((k) => k === "delete" || CLOSABLE.includes(status));

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("removal.heading")}</h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t("removal.hint")}</p>
      <div className="flex flex-wrap gap-2">
        {shown.map((kind) => (
          <ConfirmDialog
            key={kind}
            open={asking === kind}
            onOpenChange={(o) => (o ? open(kind) : setAsking(null))}
            trigger={
              <Button
                variant="outline"
                className="text-destructive"
                disabled={kind === "delete" && deleteBlocked}
                aria-describedby={
                  kind === "delete" && deleteBlocked ? `${sellerId}-delete-blocked` : undefined
                }
              >
                {kind === "delete" ? t("removal.delete") : t("removal.close")}
              </Button>
            }
            title={kind === "delete" ? t("removal.deleteTitle") : t("removal.closeTitle")}
            description={
              kind === "delete"
                ? t("removal.deleteBody", { name })
                : t("removal.closeBody", { name })
            }
            confirmLabel={
              kind === "delete" ? t("removal.confirmDelete") : t("removal.confirmClose")
            }
            pendingLabel={t("removal.working")}
            cancelLabel={t("removal.cancel")}
            tone="destructive"
            onConfirm={() => confirm(kind)}
            error={
              act.isError
                ? t(`removal.errors.${KNOWN.includes(code) ? code : "unknown"}` as never)
                : null
            }
          >
            <Field
              label={t("removal.reason")}
              required
              error={bad ? t("removal.errors.reason_required") : undefined}
            >
              {(control) => (
                <Textarea
                  {...control}
                  ref={reasonRef}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (e.target.value.trim().length >= 3) setBad(false);
                  }}
                />
              )}
            </Field>
          </ConfirmDialog>
        ))}
      </div>
      {deleteBlocked ? (
        <p id={`${sellerId}-delete-blocked`} className="max-w-prose text-sm text-muted-foreground">
          {t("removal.deleteBlocked")}
        </p>
      ) : null}
    </Card>
  );
}
