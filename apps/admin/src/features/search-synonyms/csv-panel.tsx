import { Alert, Button, Card } from "@korza/ui";
import { useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { deleteSynonym, fetchAllSynonyms, saveSynonym, setReviewed } from "./api";
import { buildSheet, countPlan, planSheet, type PlanItem, type SheetPlan } from "./csv";
import { mapSynonymError } from "./model";
import type { LocaleFilter, ReviewFilter } from "./schema";
import { useQueryClient } from "@tanstack/react-query";

const REASON = "Reviewed in a CSV sheet";

type Result = {
  done: number;
  failed: { line: number; term: string; key: string }[];
  stopped: boolean;
};

export function CsvPanel(props: { query: string; locale: LocaleFilter; review: ReviewFilter }) {
  const t = useTranslations("adminSearchSynonyms");
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<SheetPlan | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function exportSheet() {
    setBusy(true);
    setError(null);
    try {
      const rows = await fetchAllSynonyms(props);
      const url = URL.createObjectURL(
        new Blob([buildSheet(rows)], { type: "text/csv;charset=utf-8" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "search-synonyms.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(t(`errors.${mapSynonymError(e)}`));
    } finally {
      setBusy(false);
    }
  }

  async function readSheet(f: File | undefined) {
    setResult(null);
    setPlan(null);
    setConfirmRemove(false);
    setError(null);
    if (!f) return;
    setBusy(true);
    try {
      if (f.size > 1_000_000) return setPlan({ ok: false, error: "tooBig" });
      const text = await f.text();
      // Always compare with the whole list, not with the filtered view.
      const all = await fetchAllSynonyms({ query: "", locale: "", review: "all" });
      setPlan(planSheet(text, all));
    } catch (e) {
      setError(t(`errors.${mapSynonymError(e)}`));
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }

  async function apply(items: PlanItem[]) {
    setBusy(true);
    setError(null);
    const res: Result = { done: 0, failed: [], stopped: false };
    for (const i of items) {
      if (i.action === "skip" || i.action === "error") continue;
      try {
        if (i.action === "check") await setReviewed({ id: i.existing!.id, reviewed: true });
        else if (i.action === "remove")
          await deleteSynonym({
            id: i.existing!.id,
            expectedVersion: i.existing!.version,
            reason: REASON,
          });
        else
          await saveSynonym({
            id: i.existing?.id ?? null,
            expectedVersion: i.existing?.version ?? null,
            term: i.term,
            equivalents: i.equivalents!,
            locale: i.locale,
            reviewed: true,
            reason: REASON,
          });
        res.done++;
      } catch (e) {
        const key = mapSynonymError(e);
        res.failed.push({ line: i.line, term: i.term, key });
        if (key === "forbidden" || key === "network") {
          res.stopped = true;
          break;
        }
      }
    }
    setResult(res);
    setPlan(null);
    setBusy(false);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-synonyms"] }),
      qc.invalidateQueries({ queryKey: ["admin-synonym-history"] }),
    ]);
  }

  const counts = plan?.ok ? countPlan(plan.items) : null;
  const changes = counts ? counts.check + counts.change + counts.remove + counts.add : 0;

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("csv.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("csv.intro")}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => void exportSheet()}
        >
          {t("csv.export")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          {t("csv.import")}
        </Button>
        <input
          ref={file}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          aria-label={t("csv.import")}
          onChange={(e) => void readSheet(e.target.files?.[0])}
        />
      </div>
      {error ? <Alert variant="error">{error}</Alert> : null}
      {plan && !plan.ok ? <Alert variant="error">{t(`csv.sheet.${plan.error}`)}</Alert> : null}
      {plan?.ok && counts ? (
        <div className="space-y-3">
          <p className="text-sm" role="status">
            {t("csv.summary", counts)}
          </p>
          <ul className="max-h-72 space-y-1 overflow-auto text-sm">
            {plan.items
              .filter((i) => i.action !== "skip")
              .map((i) => (
                <li key={i.line} className="flex flex-wrap gap-x-2">
                  <span className="text-muted-foreground">{t("csv.line", { n: i.line })}</span>
                  <strong>{i.term || "—"}</strong>
                  <span>{t(`csv.action.${i.action}`)}</span>
                  {i.error ? (
                    <span className="text-destructive">{t(`csv.planError.${i.error}`)}</span>
                  ) : null}
                  {i.action === "change" || i.action === "add" ? (
                    <span className="text-muted-foreground">
                      {i.existing ? `${i.existing.equivalents.join(" | ")} → ` : ""}
                      {i.equivalents!.join(" | ")}
                    </span>
                  ) : null}
                </li>
              ))}
          </ul>
          {counts.remove > 0 ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={confirmRemove}
                onChange={(e) => setConfirmRemove(e.target.checked)}
              />
              {t("csv.confirmRemove", { n: counts.remove })}
            </label>
          ) : null}
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={busy || changes === 0 || (counts.remove > 0 && !confirmRemove)}
              onClick={() => void apply(plan.items)}
            >
              {t("csv.apply", { n: changes })}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setPlan(null)}>
              {t("csv.cancel")}
            </Button>
          </div>
        </div>
      ) : null}
      {result ? (
        <div className="space-y-1 text-sm" role="status">
          <p>{t("csv.done", { done: result.done, failed: result.failed.length })}</p>
          {result.stopped ? <Alert variant="error">{t("csv.stopped")}</Alert> : null}
          <ul>
            {result.failed.map((f) => (
              <li key={f.line}>
                {t("csv.line", { n: f.line })} {f.term}: {t(`errors.${f.key}`)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
