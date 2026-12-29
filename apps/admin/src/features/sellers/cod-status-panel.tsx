import { Button, Card, ConfirmDialog, Field, Textarea } from "@korza/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { type CodStatus, setSellerCodStatus } from "./api";

const VALUES: CodStatus[] = ["disabled", "eligible", "enabled", "blocked"];
const KNOWN = ["invalid_input", "forbidden", "maker_checker", "not_found"];

/**
 * Self-delivery (SELF mode) cash-on-delivery eligibility (migration 0290). Found while debugging a checkout failure:
 * parties.seller.cod_status defaults to 'disabled' and nothing else in the app ever changes it, so an organically
 * onboarded seller could never take a SELF+COD order until a staff member set this here. Same permission as Close
 * and delete (sellers.suspend): a reason and a second click, never a silent flip.
 */
export function CodStatusPanel({
  sellerId,
  name,
  codStatus,
}: {
  sellerId: string;
  name: string;
  codStatus: CodStatus;
}) {
  const t = useTranslations("adminSellers");
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState<CodStatus>(codStatus);
  const [reason, setReason] = useState("");
  const [bad, setBad] = useState(false);
  const act = useMutation({
    mutationFn: setSellerCodStatus,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["admin-seller-detail", sellerId] });
      setOpen(false);
    },
  });
  const code = act.error?.message ?? "";

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("codStatus.heading")}</h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t("codStatus.hint")}</p>
      <p className="text-sm">
        {t("codStatus.current", { status: t(`codStatus.values.${codStatus}`) })}
      </p>
      <ConfirmDialog
        open={open}
        onOpenChange={(o) => {
          if (o) {
            act.reset();
            setNext(codStatus);
            setReason("");
            setBad(false);
          }
          setOpen(o);
        }}
        trigger={<Button variant="outline">{t("codStatus.change")}</Button>}
        title={t("codStatus.title", { name })}
        description={t("codStatus.body")}
        confirmLabel={t("codStatus.confirm")}
        pendingLabel={t("codStatus.working")}
        cancelLabel={t("codStatus.cancel")}
        onConfirm={() => {
          if (reason.trim().length < 3) {
            setBad(true);
            return;
          }
          return act.mutateAsync({
            sellerId,
            codStatus: next,
            reason: reason.trim(),
            key: `cod-status-${sellerId}-${crypto.randomUUID()}`,
          });
        }}
        error={
          act.isError
            ? t(`codStatus.errors.${KNOWN.includes(code) ? code : "unknown"}` as never)
            : null
        }
      >
        <Field label={t("codStatus.newStatus")} required>
          {(c) => (
            <select
              {...c}
              className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={next}
              onChange={(e) => setNext(e.target.value as CodStatus)}
            >
              {VALUES.map((v) => (
                <option key={v} value={v}>
                  {t(`codStatus.values.${v}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label={t("codStatus.reason")}
          hint={t("codStatus.reasonHint")}
          required
          error={bad ? t("codStatus.errors.invalid_input") : undefined}
        >
          {(c) => (
            <Textarea
              {...c}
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
    </Card>
  );
}
