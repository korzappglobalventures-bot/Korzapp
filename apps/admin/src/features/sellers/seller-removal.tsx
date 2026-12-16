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
  Field,
  Textarea,
} from "@korza/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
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

/**
 * Close or delete one seller (migration 0176). Close keeps every record and hides the shop; delete is only for a seller with no history, which the
 * database checks. Both need a reason and a second click in a dialog.
 */
export function SellerRemoval({
  sellerId,
  name,
  status,
  onDone,
}: {
  sellerId: string;
  name: string;
  status: string;
  onDone: (kind: RemovalKind) => void;
}) {
  const t = useTranslations("adminSellers");
  const qc = useQueryClient();
  const [asking, setAsking] = useState<RemovalKind | null>(null);
  const [reason, setReason] = useState("");
  const [bad, setBad] = useState(false);
  const act = useMutation({
    mutationFn: removeSeller,
    onSuccess: async (_, args) => {
      setAsking(null);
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
  const confirm = () => {
    if (!asking || act.isPending) return;
    if (reason.trim().length < 3) {
      setBad(true);
      return;
    }
    act.mutate({
      kind: asking,
      sellerId,
      reason: reason.trim(),
      key: `${asking}-${sellerId}-${crypto.randomUUID()}`,
    });
  };

  return (
    <Card className="space-y-3 p-3">
      <h2 className="text-sm font-semibold">{t("removal.heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("removal.hint")}</p>
      <div className="flex flex-wrap gap-2">
        {CLOSABLE.includes(status) ? (
          <Button variant="outline" onClick={() => open("close")}>
            {t("removal.close")}
          </Button>
        ) : null}
        <Button variant="destructive" onClick={() => open("delete")}>
          {t("removal.delete")}
        </Button>
      </div>
      <AlertDialog
        open={asking !== null}
        onOpenChange={(o) => (o || act.isPending ? undefined : setAsking(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {asking === "delete" ? t("removal.deleteTitle") : t("removal.closeTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking === "delete"
                ? t("removal.deleteBody", { name })
                : t("removal.closeBody", { name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field
            label={t("removal.reason")}
            required
            {...(bad ? { error: t("removal.errors.reason_required") } : {})}
          >
            {(control) => (
              <Textarea
                {...control}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          {act.isError ? (
            <Alert variant="error">
              {t(`removal.errors.${KNOWN.includes(code) ? code : "unknown"}` as never)}
            </Alert>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={act.isPending}>{t("removal.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={act.isPending}
              onClick={(e) => {
                e.preventDefault();
                confirm();
              }}
            >
              {act.isPending ? t("removal.working") : t("removal.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
