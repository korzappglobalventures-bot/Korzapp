import {
  Button,
  Card,
  ConfirmDialog,
  Field,
  FormMessage,
  Input,
  Skeleton,
  Textarea,
  formatDate,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import {
  useRemoveSellerLicence,
  useSaveSellerLicence,
  useSellerLicences,
  useVerifySellerLicence,
} from "./hooks";
import type { LicenceRow } from "./schema";

function errorKey(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (m === "forbidden" || m === "not_authenticated") return "forbidden";
  if (m === "maker_checker") return "makerChecker";
  if (m === "licence_expired") return "expired";
  if (m === "invalid_state") return "invalidState";
  if (m === "invalid_input") return "invalid";
  if (m === "not_found") return "notFound";
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}

function RemoveButton({ sellerId, row }: { sellerId: string; row: LicenceRow }) {
  const t = useTranslations("wave3AdminCatalog");
  const remove = useRemoveSellerLicence();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" size="sm" variant="outline">
          {t("licences.remove")}
        </Button>
      }
      title={t("licences.removeTitle", { name: row.name })}
      description={t("licences.removeBody")}
      confirmLabel={t("licences.remove")}
      pendingLabel={t("licences.working")}
      cancelLabel={t("licences.cancel")}
      tone="destructive"
      onConfirm={async () => {
        if (reason.trim().length < 5) throw new Error("invalid_input");
        await remove.mutateAsync({ sellerId, code: row.code, reason });
        setOpen(false);
        setReason("");
      }}
      error={remove.error ? t(`licences.errors.${errorKey(remove.error)}` as never) : null}
    >
      <Field label={t("licences.removeReason")} hint={t("licences.removeReasonHint")} required>
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

/**
 * The licence checklist of a product's shop (migration 0254): what its categories need, what staff recorded, who verified.
 * Informational only: an unverified or expired licence blocks nothing today.
 */
export function LicencesPanel({ sellerId }: { sellerId: string }) {
  const t = useTranslations("wave3AdminCatalog");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useSellerLicences(sellerId);
  const save = useSaveSellerLicence();
  const verify = useVerifySellerLicence();
  const [code, setCode] = useState("");
  const [number, setNumber] = useState("");
  const [expires, setExpires] = useState("");
  const [note, setNote] = useState("");
  const [bad, setBad] = useState(false);

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    return forbidden ? null : (
      <Card className="space-y-2 p-4" role="region" aria-label={t("licences.heading")}>
        <h2 className="text-base font-semibold">{t("licences.heading")}</h2>
        <FormMessage tone="error">{t("licences.loadError")}</FormMessage>
        <Button variant="outline" onClick={() => void q.refetch()}>
          {t("licences.retry")}
        </Button>
      </Card>
    );
  }
  if (q.isPending) return <Skeleton className="h-24 w-full" />;
  const d = q.data;
  const canEdit = d.can_edit !== false;
  const startEdit = (r: LicenceRow) => {
    setCode(r.code);
    setNumber(r.number ?? "");
    setExpires(r.expires_on ?? "");
    setNote(r.note ?? "");
  };
  const submit = () => {
    if (!code || number.trim().length < 2) return setBad(true);
    setBad(false);
    save.mutate(
      { sellerId, code, number, expiresOn: expires, note },
      { onSuccess: () => (setCode(""), setNumber(""), setExpires(""), setNote("")) },
    );
  };
  const err = save.error ?? verify.error;
  return (
    <Card className="space-y-3 p-4" role="region" aria-label={t("licences.heading")}>
      <h2 className="text-base font-semibold">
        {t("licences.title", { shop: d.seller.display_name })}
      </h2>
      <p className="text-sm text-muted-foreground">{t("licences.explain")}</p>
      {!canEdit ? <p className="text-sm text-muted-foreground">{t("licences.readOnly")}</p> : null}
      {d.checklist.length === 0 ? (
        <p className="text-sm">{t("licences.none")}</p>
      ) : (
        <ul className="space-y-2">
          {d.checklist.map((r) => (
            <li key={r.code} className="space-y-1 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{r.name}</span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                    r.status === "verified"
                      ? "border-success text-success"
                      : r.status === "expired"
                        ? "border-destructive text-destructive"
                        : "border-border text-muted-foreground"
                  }`}
                >
                  {t(`licences.status.${r.status}`)}
                </span>
                {!r.required ? (
                  <span className="text-xs text-muted-foreground">{t("licences.notRequired")}</span>
                ) : null}
              </div>
              {r.required ? (
                <p className="text-sm text-muted-foreground">
                  {t("licences.neededBy", { categories: r.categories.join(", ") })}
                </p>
              ) : null}
              {r.number ? (
                <div className="space-y-1">
                  {r.code === "fssai" ? (
                    <p className="text-sm">
                      <span className="text-muted-foreground">{t("licences.fssaiNumber")}: </span>
                      <span className="font-mono text-base font-semibold [overflow-wrap:anywhere]">
                        {r.number}
                      </span>
                    </p>
                  ) : null}
                  <p className="text-sm [overflow-wrap:anywhere]">
                    {(() => {
                      const expiry = r.expires_on
                        ? formatDate(r.expires_on, locale)
                        : t("licences.noExpiry");
                      return r.code === "fssai"
                        ? t("licences.expiryLine", { expiry })
                        : t("licences.numberLine", { number: r.number, expiry });
                    })()}
                    {r.verified_at
                      ? ` · ${t("licences.verifiedAt", { at: formatDate(r.verified_at, locale) })}`
                      : ""}
                  </p>
                  {r.entered_by_shop === true || r.entered_by_shop === false ? (
                    <p className="text-sm text-muted-foreground">
                      {r.entered_by_shop
                        ? t("licences.enteredByShop")
                        : t("licences.enteredByStaff")}
                      {r.entered_by_shop && r.status === "unverified"
                        ? ` ${t("licences.checkBeforeVerify")}`
                        : ""}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2 pt-1">
                {canEdit ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => startEdit(r)}>
                    {r.number ? t("licences.edit") : t("licences.record")}
                  </Button>
                ) : null}
                {canEdit && r.status === "unverified" ? (
                  <Button
                    type="button"
                    size="sm"
                    loading={verify.isPending}
                    onClick={() => verify.mutate({ sellerId, code: r.code })}
                  >
                    {t("licences.verify")}
                  </Button>
                ) : null}
                {canEdit && r.number ? <RemoveButton sellerId={sellerId} row={r} /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          noValidate
          className="space-y-3 border-t border-border pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <h3 className="text-sm font-semibold">{t("licences.formTitle")}</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("licences.kind")} required>
              {(c) => (
                <select
                  {...c}
                  className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                >
                  <option value="">{t("licences.kindPlaceholder")}</option>
                  {d.codes.map((k) => (
                    <option key={k} value={k}>
                      {d.checklist.find((r) => r.code === k)?.name ?? k}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field
              label={t("licences.number")}
              error={bad ? t("licences.numberRequired") : undefined}
              required
            >
              {(c) => (
                <Input
                  {...c}
                  value={number}
                  maxLength={60}
                  onChange={(e) => setNumber(e.target.value)}
                />
              )}
            </Field>
            <Field label={t("licences.expires")} hint={t("licences.expiresHint")}>
              {(c) => (
                <Input
                  {...c}
                  type="date"
                  value={expires}
                  onChange={(e) => setExpires(e.target.value)}
                />
              )}
            </Field>
            <Field label={t("licences.note")} hint={t("licences.noteHint")}>
              {(c) => (
                <Input
                  {...c}
                  value={note}
                  maxLength={200}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </Field>
          </div>
          {err ? (
            <FormMessage tone="error">{t(`licences.errors.${errorKey(err)}` as never)}</FormMessage>
          ) : null}
          <Button type="submit" loading={save.isPending}>
            {t("licences.save")}
          </Button>
        </form>
      ) : null}
    </Card>
  );
}
