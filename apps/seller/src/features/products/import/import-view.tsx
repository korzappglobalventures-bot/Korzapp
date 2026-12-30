import {
  Alert,
  Button,
  Card,
  Checkbox,
  Field,
  FileInput,
  Skeleton,
  buttonVariants,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { fetchCategoryAttributes } from "../api";
import { CategoryTemplate } from "./category-template";
import { downloadBlob, downloadCsv } from "./download";
import { csvToXlsx, isXlsxFile, MAX_XLSX_BYTES, XLSX_MIME, xlsxToCsv } from "./xlsx";
import type { CategoryAttribute } from "../detail-schema";
import { useCategories, useSellerBrands, useSellerId } from "../hooks";
import {
  applyAttributes,
  buildTemplate,
  isValid,
  MAX_FILE_BYTES,
  parseImport,
  type ImportRow,
  type RowError,
} from "./model";
import { runImport, type ImportSummary, type RowOutcome } from "./run";
import { alreadyInShop, fetchExistingTitles } from "./existing";
import { usePickupAddress } from "../../pickup-address/hooks";

type Stage = "pick" | "checking" | "preview" | "running" | "done";

/** Bulk upload: pick a sheet, see every row checked, import the valid ones as drafts. Nothing is sent to the server before "Import". */
export function ImportView() {
  const t = useTranslations("products");
  const categories = useCategories();
  const sellerId = useSellerId();
  const brands = useSellerBrands(sellerId.data);
  const [stage, setStage] = useState<Stage>("pick");
  const [fileError, setFileError] = useState<RowError | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [attrFailed, setAttrFailed] = useState(false);
  // Products whose name is already in the shop (by product ref): left out unless the seller asks for them (MISSING.md 10).
  const [dups, setDups] = useState<Set<string>>(new Set());
  const [includeDups, setIncludeDups] = useState(false);
  const [dupCheck, setDupCheck] = useState<"done" | "partial" | "failed">("done");
  const pickup = usePickupAddress();
  const abort = useRef<AbortController | null>(null);
  const importId = useRef(crypto.randomUUID());

  const tv = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const msg = (e: RowError) => tv(`import.errors.${e.code}`, { value: e.param ?? "" });

  const onFile = async (file: File | undefined) => {
    setFileError(null);
    setAttrFailed(false);
    if (!file) return;
    const excel = isXlsxFile(file);
    if (file.size > (excel ? MAX_XLSX_BYTES : MAX_FILE_BYTES)) {
      setFileError({ code: "tooBig" });
      return;
    }
    if (!categories.data) {
      setFileError({ code: "categoriesNotLoaded" });
      return;
    }
    setStage("checking");
    let text: string;
    try {
      text = excel ? await xlsxToCsv(file) : await file.text();
    } catch {
      setFileError({ code: "xlsxUnreadable" });
      setStage("pick");
      return;
    }
    const parsed = parseImport(
      text,
      categories.data,
      brands.data?.map((b) => ({ id: b.id, name: b.name })) ?? null,
    );
    if (parsed.fileError) {
      setFileError(parsed.fileError);
      setStage("pick");
      return;
    }
    const used = [
      ...new Set(parsed.rows.map((r) => r.categoryId).filter((c): c is string => c !== null)),
    ];
    const byCategory = new Map<string, CategoryAttribute[]>();
    try {
      await Promise.all(
        used.map(async (id) => byCategory.set(id, await fetchCategoryAttributes(id))),
      );
      applyAttributes(parsed.rows, byCategory);
    } catch {
      setAttrFailed(true);
      setStage("pick");
      return;
    }
    try {
      const existing = await fetchExistingTitles();
      setDups(alreadyInShop(parsed.rows, existing.titles));
      setDupCheck(existing.complete ? "done" : "partial");
    } catch {
      // the check is a help, not a gate: the sheet can still be imported
      setDups(new Set());
      setDupCheck("failed");
    }
    setIncludeDups(false);
    importId.current = crypto.randomUUID();
    setRows(parsed.rows);
    setStage("preview");
  };

  const start = async () => {
    if (!sellerId.data) return;
    abort.current = new AbortController();
    setProgress({ done: 0, total: importable.length });
    setStage("running");
    const result = await runImport({
      rows: importable,
      sellerId: sellerId.data,
      importId: importId.current,
      signal: abort.current.signal,
      onProgress: (done, total) => setProgress({ done, total }),
    });
    setSummary(result);
    setStage("done");
  };

  const leftOut = (r: ImportRow) => !includeDups && dups.has(r.ref);
  const importable = rows.filter((r) => !leftOut(r));
  const validCount = importable.filter(isValid).length;
  const problemCount = importable.length - validCount;
  const dupProducts = new Set(rows.filter((r) => dups.has(r.ref)).map((r) => r.ref)).size;
  const rowItem = (r: ImportRow) => (
    <li
      key={r.line}
      className={`rounded-md border p-2 text-sm ${isValid(r) || leftOut(r) ? "border-border" : "border-destructive"}`}
    >
      <p className="font-medium">
        {t("import.line", { line: r.line })} · {r.title || "—"} · {r.skuCode || "—"}
      </p>
      {leftOut(r) ? (
        <p className="text-muted-foreground">{t("import.rowAlreadyInShop")}</p>
      ) : isValid(r) ? (
        <p className="text-muted-foreground">{t("import.rowOk")}</p>
      ) : (
        <ul className="list-disc pl-5 text-destructive">
          {r.errors.map((e, i) => (
            <li key={i}>{msg(e)}</li>
          ))}
        </ul>
      )}
    </li>
  );
  const outcomeOf = (line: number): RowOutcome | undefined =>
    summary?.outcomes.find((o) => o.line === line);

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <h2 className="text-base font-semibold">{t("import.how.title")}</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t("import.how.one")}</li>
          <li>{t("import.how.two")}</li>
          <li>{t("import.how.three")}</li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!categories.data}
            onClick={() =>
              categories.data &&
              void csvToXlsx(buildTemplate(categories.data)).then((b) =>
                downloadBlob("korza-products-template.xlsx", b),
              )
            }
          >
            {t("import.templateExcel")}
          </Button>
          <Button
            variant="outline"
            disabled={!categories.data}
            onClick={() =>
              categories.data &&
              downloadCsv("korza-products-template.csv", buildTemplate(categories.data))
            }
          >
            {t("import.template")}
          </Button>
        </div>
        <CategoryTemplate />
      </Card>

      {fileError ? <Alert variant="error">{msg(fileError)}</Alert> : null}
      {attrFailed ? <Alert variant="error">{t("import.attributesFailed")}</Alert> : null}
      {categories.isError ? <Alert variant="error">{t("import.categoriesFailed")}</Alert> : null}

      {stage === "pick" || stage === "checking" ? (
        <Card className="space-y-2 p-4">
          <Field label={t("import.file")} hint={t("import.limits")} required>
            {(control) => (
              <FileInput
                {...control}
                size="lg"
                buttonLabel={t("import.chooseFile")}
                noFileLabel={t("import.noFile")}
                accept={`.csv,text/csv,.xlsx,${XLSX_MIME}`}
                disabled={stage === "checking" || categories.isPending}
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
            )}
          </Field>
          {stage === "checking" ? <Skeleton className="h-10 w-full" /> : null}
        </Card>
      ) : null}

      {stage === "pick" || stage === "preview" ? (
        pickup.data && !pickup.data.has_address ? (
          <Alert variant="info">
            <p>{t("import.noPickupAddress")}</p>
            <Link
              to="/settings/delivery"
              className="inline-flex min-h-12 items-center font-semibold underline"
            >
              {t("import.addPickupAddress")}
            </Link>
          </Alert>
        ) : null
      ) : null}

      {stage === "preview" ? (
        <Card className="space-y-3 p-4">
          <h2 className="text-base font-semibold">{t("import.preview")}</h2>
          <p>{t("import.counts", { valid: validCount, invalid: problemCount })}</p>
          {dupProducts > 0 ? (
            <div className="space-y-2 rounded-md border border-border p-3">
              <p className="text-sm">{t("import.alreadyInShop", { count: dupProducts })}</p>
              <Checkbox
                label={t("import.includeAlreadyInShop")}
                checked={includeDups}
                onChange={(e) => setIncludeDups(e.target.checked)}
              />
            </div>
          ) : null}
          {dupCheck === "partial" ? (
            <p className="text-sm text-muted-foreground">{t("import.dupCheckPartial")}</p>
          ) : dupCheck === "failed" ? (
            <p className="text-sm text-muted-foreground">{t("import.dupCheckFailed")}</p>
          ) : null}
          {/* Everything left out as already in the store is not a sheet error: the note above says why. */}
          {validCount === 0 && problemCount > 0 ? (
            <Alert variant="error">{t("import.nothingValid")}</Alert>
          ) : null}
          {validCount > 0 && problemCount > 0 ? (
            <Alert variant="info">{t("import.partial")}</Alert>
          ) : null}
          {/* The counts and the action come before the row list, so they are not below hundreds of rows. */}
          <div className="flex flex-wrap gap-2">
            {validCount > 0 ? (
              <Button size="lg" disabled={!sellerId.data} onClick={() => void start()}>
                {t("import.start", { count: validCount })}
              </Button>
            ) : null}
            <Button
              size="lg"
              variant="outline"
              onClick={() => {
                setRows([]);
                setStage("pick");
              }}
            >
              {t("import.choose")}
            </Button>
          </div>
          {/* Rows with problems first; ready and left-out rows fold away, so a long sheet does not bury them. */}
          {problemCount > 0 ? (
            <ul className="space-y-2" aria-label={t("import.problemRows", { count: problemCount })}>
              {importable.filter((r) => !isValid(r)).map(rowItem)}
            </ul>
          ) : null}
          {validCount > 0 ? (
            <details className="rounded-md border border-border">
              <summary className="flex min-h-12 cursor-pointer items-center px-3 text-sm font-medium">
                {t("import.readyRows", { count: validCount })}
              </summary>
              <ul className="space-y-2 p-2">{importable.filter(isValid).map(rowItem)}</ul>
            </details>
          ) : null}
          {rows.length > importable.length ? (
            <details className="rounded-md border border-border">
              <summary className="flex min-h-12 cursor-pointer items-center px-3 text-sm font-medium">
                {t("import.leftOutRows", { count: rows.length - importable.length })}
              </summary>
              <ul className="space-y-2 p-2">{rows.filter(leftOut).map(rowItem)}</ul>
            </details>
          ) : null}
        </Card>
      ) : null}

      {stage === "running" ? (
        <Card className="space-y-3 p-4" aria-live="polite">
          <p>{t("import.progress", { done: progress.done, total: progress.total })}</p>
          <progress
            className="h-3 w-full"
            value={progress.done}
            max={Math.max(progress.total, 1)}
          />
          <Button variant="outline" onClick={() => abort.current?.abort()}>
            {t("import.stop")}
          </Button>
        </Card>
      ) : null}

      {stage === "done" && summary ? (
        <Card className="space-y-3 p-4">
          <h2 className="text-base font-semibold">{t("import.summary")}</h2>
          {summary.cancelled ? <Alert variant="info">{t("import.stopped")}</Alert> : null}
          <p>
            {t("import.result", {
              imported: summary.imported,
              products: summary.products,
              skipped: summary.skipped,
              failed: summary.failed,
            })}
          </p>
          <p className="text-sm text-muted-foreground">{t("import.nextSteps")}</p>
          {summary.failed + summary.skipped > 0 ? (
            <ul className="space-y-1 text-sm">
              {rows
                .filter((r) => outcomeOf(r.line)?.status !== "imported" && outcomeOf(r.line))
                .map((r) => {
                  const o = outcomeOf(r.line)!;
                  return (
                    <li key={r.line}>
                      {t("import.line", { line: r.line })} ·{" "}
                      {o.status === "failed"
                        ? t(`errors.${o.error}` as never)
                        : o.status === "skipped" && o.reason === "product"
                          ? t("import.skippedProduct")
                          : t("import.skippedInvalid")}
                    </li>
                  );
                })}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Link
              to="/products"
              className={buttonVariants({
                variant: summary.imported > 0 ? "default" : "outline",
                size: "lg",
              })}
            >
              {t("import.toProducts")}
            </Link>
            <Button
              variant="outline"
              size="lg"
              onClick={() => {
                setRows([]);
                setSummary(null);
                setStage("pick");
              }}
            >
              {t("import.another")}
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
