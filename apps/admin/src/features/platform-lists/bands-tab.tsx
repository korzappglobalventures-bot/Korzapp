import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  FormMessage,
  Input,
  Skeleton,
  formatMoney,
  parseRupeesToPaise,
  sanitizeRupees,
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskLoadError } from "../shell/admin-page";
import { DeleteDialog } from "./delete-dialog";
import { listErrorKey } from "./errors";
import { useDeleteFeeBand, useFeeBands, useSaveFeeBand } from "./hooks";
import type { FeeBand } from "./schema";

const rupees = (paise: number) => (paise / 100).toString();

/** Delivery fee bands by order value (migration 0255). Staff-entered. NOTHING reads them yet, and the self-delivery fee cap is unchanged. */
export function BandsTab() {
  const t = useTranslations("wave3AdminCatalog");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const list = useFeeBands();
  const save = useSaveFeeBand();
  const del = useDeleteFeeBand();
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [fee, setFee] = useState("");
  const [note, setNote] = useState("");
  const [bad, setBad] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<FeeBand | null>(null);
  const showSkeleton = useDelayed(list.isPending);

  const reset = () => (
    setEditId(null),
    setName(""),
    setMin(""),
    setMax(""),
    setFee(""),
    setNote("")
  );
  const submit = () => {
    const minP = parseRupeesToPaise(min);
    const maxP = max.trim() === "" ? null : parseRupeesToPaise(max);
    const feeP = parseRupeesToPaise(fee);
    if (name.trim().length < 2) return setBad("name");
    if (minP === null) return setBad("min");
    if (maxP !== null && maxP <= minP) return setBad("max");
    if (feeP === null) return setBad("fee");
    setBad(null);
    save.mutate(
      { id: editId, name, minPaise: minP, maxPaise: maxP, feePaise: feeP, note },
      { onSuccess: reset },
    );
  };
  const edit = (b: FeeBand) => (
    setEditId(b.id),
    setName(b.name),
    setMin(rupees(b.min_paise)),
    setMax(b.max_paise === null ? "" : rupees(b.max_paise)),
    setFee(rupees(b.fee_paise)),
    setNote(b.note ?? "")
  );
  const range = (b: FeeBand) =>
    b.max_paise === null
      ? t("bands.rangeOpen", { min: formatMoney(b.min_paise, locale) })
      : t("bands.range", {
          min: formatMoney(b.min_paise, locale),
          max: formatMoney(b.max_paise, locale),
        });

  return (
    <div className="space-y-4">
      <Alert variant="info">{t("bands.intro")}</Alert>
      <Card className="space-y-3 p-4">
        <h2 className="text-base font-semibold">
          {editId ? t("bands.editTitle") : t("bands.addTitle")}
        </h2>
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field
            label={t("bands.name")}
            error={bad === "name" ? t("bands.nameRequired") : undefined}
            required
          >
            {(c) => (
              <Input {...c} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            )}
          </Field>
          <Field
            label={t("bands.min")}
            error={bad === "min" ? t("bands.moneyRequired") : undefined}
            required
          >
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={min}
                onChange={(e) => setMin(sanitizeRupees(e.target.value))}
              />
            )}
          </Field>
          <Field
            label={t("bands.max")}
            hint={t("bands.maxHint")}
            error={bad === "max" ? t("bands.maxInvalid") : undefined}
          >
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={max}
                onChange={(e) => setMax(sanitizeRupees(e.target.value))}
              />
            )}
          </Field>
          <Field
            label={t("bands.fee")}
            error={bad === "fee" ? t("bands.moneyRequired") : undefined}
            required
          >
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={fee}
                onChange={(e) => setFee(sanitizeRupees(e.target.value))}
              />
            )}
          </Field>
          <Field label={t("bands.note")} hint={t("bands.noteHint")}>
            {(c) => (
              <Input
                {...c}
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {save.error ? (
            <FormMessage tone="error">
              {t(`platformLists.errors.${listErrorKey(save.error)}` as never)}
            </FormMessage>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" loading={save.isPending}>
              {editId ? t("bands.saveEdit") : t("bands.add")}
            </Button>
            {editId ? (
              <Button type="button" variant="outline" onClick={reset}>
                {t("platformLists.cancel")}
              </Button>
            ) : null}
          </div>
        </form>
      </Card>
      {list.isError ? (
        <DeskLoadError
          title={t("bands.errorTitle")}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.isPending ? (
        <div aria-busy="true" className="space-y-2">
          {showSkeleton ? <Skeleton className="h-14 w-full" /> : null}
        </div>
      ) : list.data.items.length === 0 ? (
        <EmptyState title={t("bands.empty")} hint={t("bands.emptyHint")} />
      ) : (
        <ul className="space-y-2">
          {list.data.items.map((b) => (
            <li
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3"
            >
              <div className="min-w-0">
                <p className="font-medium [overflow-wrap:anywhere]">{b.name}</p>
                <p className="text-sm text-muted-foreground">
                  {range(b)} · {t("bands.feeLine", { fee: formatMoney(b.fee_paise, locale) })}
                  {b.note ? ` · ${b.note}` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => edit(b)}>
                  {t("platformLists.edit")}
                </Button>
                <Button type="button" variant="outline" onClick={() => setDeleting(b)}>
                  {t("platformLists.delete")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {deleting ? (
        <DeleteDialog
          title={t("bands.deleteTitle", { name: deleting.name })}
          pending={del.isPending}
          error={del.error}
          onClose={() => setDeleting(null)}
          onDelete={(reason) => del.mutateAsync({ id: deleting.id, reason })}
        />
      ) : null}
    </div>
  );
}
