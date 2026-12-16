import { Alert, Button, Card, Field, Input, Textarea, inputClassName } from "@korza/ui";
import { percentTextToBps } from "@korza/shared";
import { useState } from "react";
import { useTranslations } from "use-intl";
import type { BulkTarget } from "./api";
import { BatchList } from "./bulk-list";
import { bpsToPercent, canSendBulk, isUuid, startOfDayIst } from "./helpers";
import { useBulkPreview, useProposeBulk } from "./hooks";
import { CategorySelect, PanelHeading, useErrorText, useMoney } from "./parts";
import { bulkKinds, type BulkKind, type BulkPreview } from "./schema";

type Form = { kind: BulkKind; target: string; rate: string; from: string; reason: string };
const EMPTY: Form = { kind: "category", target: "", rate: "", from: "", reason: "" };
const FORM_ERRORS = ["targetInvalid", "rateInvalid", "dateInvalid", "reasonInvalid"];

/** The form as a server call, or the key of the first thing wrong with it. */
export function parseBulk(f: Form): { target: BulkTarget } | { error: string } {
  const id = f.target.trim();
  if (f.kind === "category" ? id === "" : !isUuid(id)) return { error: "targetInvalid" };
  const bps = percentTextToBps(f.rate);
  if (bps === null) return { error: "rateInvalid" };
  if (f.from !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(f.from)) return { error: "dateInvalid" };
  return {
    target: {
      kind: f.kind,
      targetId: id,
      bps,
      validFrom: f.from === "" ? null : startOfDayIst(f.from),
    },
  };
}

function PreviewBox({ p }: { p: BulkPreview }) {
  const t = useTranslations("adminFees");
  const money = useMoney();
  const rate = (bps: number | null) => (bps === null ? "—" : bpsToPercent(bps));
  const cash = (paise: number | null) => (paise === null ? "—" : money(paise));
  return (
    <div className="space-y-2">
      <Alert variant="info">
        <p className="font-medium">{t("bulk.effectHeading")}</p>
        <p>{t("bulk.counts", { total: p.total, ok: p.ok })}</p>
        <p>{t("bulk.skipped", { unchanged: p.unchanged, blocked: p.blocked })}</p>
        <p>{t("bulk.direction", { rising: p.rising, falling: p.falling, unknown: p.unknown })}</p>
        {p.increase ? (
          <p>
            {p.notice_days === null
              ? t("form.noticeNotSet")
              : t("form.noticeDays", { days: p.notice_days })}
          </p>
        ) : null}
      </Alert>
      {p.outside_guardrail > 0 ? (
        <Alert variant="error">{t("bulk.outsideGuardrail", { count: p.outside_guardrail })}</Alert>
      ) : null}
      {p.notice_blocked > 0 ? (
        <Alert variant="error">{t("bulk.noticeBlocked", { count: p.notice_blocked })}</Alert>
      ) : null}
      {p.ok === 0 ? <Alert variant="error">{t("bulk.nothingToChange")}</Alert> : null}
      {p.sample.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <caption className="py-1 text-start text-muted-foreground">
              {t("bulk.sampleCaption", { count: p.sample.length })}
            </caption>
            <thead>
              <tr>
                {(
                  [
                    "product",
                    "price",
                    "rateBefore",
                    "rateAfter",
                    "takeBefore",
                    "takeAfter",
                  ] as const
                ).map((k) => (
                  <th key={k} scope="col" className="px-2 py-1 text-start font-medium">
                    {t(`bulk.sample.${k}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.sample.map((s) => (
                <tr key={s.product_id} className="border-t border-border tabular-nums">
                  <td className="px-2 py-1">{s.title ?? t("unknownTarget")}</td>
                  <td className="px-2 py-1">{cash(s.price_paise)}</td>
                  <td className="px-2 py-1">{rate(s.current_bps)}</td>
                  <td className="px-2 py-1">{rate(s.proposed_bps)}</td>
                  <td className="px-2 py-1">{cash(s.take_home_before_paise)}</td>
                  <td className="px-2 py-1">{cash(s.take_home_after_paise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

export function BulkTab({ focus }: { focus: boolean }) {
  const t = useTranslations("adminFees");
  const errorText = useErrorText();
  const previewMut = useBulkPreview();
  const propose = useProposeBulk();
  const [f, setF] = useState<Form>(EMPTY);
  const [checked, setChecked] = useState<{ key: string; preview: BulkPreview } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const set = (patch: Partial<Form>) => {
    setF((prev) => ({ ...prev, ...patch }));
    setChecked(null);
    setSent(false);
  };
  const key = JSON.stringify([f.kind, f.target.trim(), f.rate, f.from]);
  const ready = checked !== null && checked.key === key;
  const preview = ready ? checked.preview : null;
  const canSend = preview !== null && canSendBulk(preview);

  const check = () => {
    setError(null);
    const parsed = parseBulk(f);
    if ("error" in parsed) return setError(parsed.error);
    previewMut.mutate(parsed.target, {
      onSuccess: (p) => setChecked({ key, preview: p }),
      onError: (e) => setError(e.message),
    });
  };
  const send = () => {
    setError(null);
    const parsed = parseBulk(f);
    if ("error" in parsed) return setError(parsed.error);
    const reason = f.reason.trim();
    if (reason.length < 3 || reason.length > 500) return setError("reasonInvalid");
    propose.mutate(
      { ...parsed.target, reason },
      {
        onSuccess: () => {
          setF(EMPTY);
          setChecked(null);
          setSent(true);
        },
        onError: (e) => setError(e.message),
      },
    );
  };
  const cap = preview?.cap ?? null;
  const message = (code: string) =>
    FORM_ERRORS.includes(code)
      ? t(`bulk.${code}` as never)
      : code === "bulk_too_large" && cap !== null
        ? t("bulk.tooLarge", { cap })
        : errorText(code);

  return (
    <section aria-labelledby="fees-bulk" className="space-y-4">
      <PanelHeading id="fees-bulk" focus={focus}>
        {t("bulk.heading")}
      </PanelHeading>
      <p className="text-sm text-muted-foreground">{t("bulk.rule")}</p>
      <Card className="space-y-3 p-3">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            check();
          }}
        >
          <Field label={t("bulk.kindLabel")} required>
            {(c) => (
              <select
                {...c}
                className={inputClassName}
                value={f.kind}
                onChange={(e) => set({ kind: e.target.value as BulkKind, target: "" })}
              >
                {bulkKinds.map((k) => (
                  <option key={k} value={k}>
                    {t(`bulk.kind.${k}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {f.kind === "category" ? (
            <>
              <CategorySelect value={f.target} onChange={(id) => set({ target: id })} />
              <p className="text-sm text-muted-foreground">{t("bulk.categoryHint")}</p>
            </>
          ) : (
            <Field
              label={t(f.kind === "seller" ? "bulk.sellerIdLabel" : "bulk.brandIdLabel")}
              hint={t("bulk.idHint")}
              required
            >
              {(c) => (
                <Input
                  {...c}
                  autoComplete="off"
                  spellCheck={false}
                  value={f.target}
                  onChange={(e) => set({ target: e.target.value })}
                />
              )}
            </Field>
          )}
          <Field label={t("form.rateLabel")} hint={t("form.rateHint")} required>
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={f.rate}
                onChange={(e) => set({ rate: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("form.fromLabel")} hint={t("form.fromHint")}>
            {(c) => (
              <input
                {...c}
                type="date"
                className={inputClassName}
                value={f.from}
                onChange={(e) => set({ from: e.target.value })}
              />
            )}
          </Field>
          {preview ? <PreviewBox p={preview} /> : null}
          {canSend ? (
            <Field label={t("form.reasonLabel")} hint={t("form.reasonHint")} required>
              {(c) => (
                <Textarea
                  {...c}
                  value={f.reason}
                  onChange={(e) => setF({ ...f, reason: e.target.value })}
                />
              )}
            </Field>
          ) : null}
          {error ? <Alert variant="error">{message(error)}</Alert> : null}
          {sent ? <Alert variant="success">{t("bulk.sent")}</Alert> : null}
          <div className="flex justify-end gap-2">
            <Button type="submit" variant="outline" disabled={previewMut.isPending}>
              {t("form.check")}
            </Button>
            <Button type="button" disabled={!canSend || propose.isPending} onClick={send}>
              {t("form.send")}
            </Button>
          </div>
        </form>
      </Card>
      <BatchList />
    </section>
  );
}
