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
import { useLocale, useTranslations } from "use-intl";
import { BulkSubmit } from "../bulk-submit-panel";
import { fetchCategoryAttributes } from "../api";
import { CategoryTemplate } from "./category-template";
import { ColumnMapper } from "./column-mapper";
import { parseCsv } from "./csv";
import type { Mapping } from "./mapping";
import { downloadBlob, downloadCsv } from "./download";
import { mergeParts, RENAMED_REF, type SheetPart } from "./multi";
import { runPhotos, type PhotoSummary } from "./photo-run";
import { photoCount, planPhotos } from "./photos";
import { csvToXlsx, isXlsxFile, MAX_XLSX_BYTES, XLSX_MIME, xlsxToCsv } from "./xlsx";
import type { CategoryAttribute } from "../detail-schema";
import { useCategories, useSellerBrands, useSellerId } from "../hooks";
import {
  applyAttributes,
  BASE_COLUMNS,
  buildSampleSheet,
  SAMPLE_CATEGORY_TRIES,
  isValid,
  MAX_FILE_BYTES,
  MAX_ROWS,
  parseImport,
  type ImportRow,
  type RowError,
} from "./model";
import { runImport, type ImportSummary, type RowOutcome } from "./run";
import { alreadyInShop, fetchExistingTitles } from "./existing";
import { usePickupAddress } from "../../pickup-address/hooks";

type Stage = "pick" | "map" | "checking" | "preview" | "running" | "done";

/** One chosen file. A file in our format is ready as it is; one in the seller's own format becomes ready after its columns are matched. */
interface Source {
  name: string;
  table: string[][];
  ours: boolean;
  part: SheetPart | null;
  mapping: Mapping | null;
}

/** The generic sample sheet: reads the details of the first few categories to pick one a bare row is valid in (see buildSampleSheet). */
async function sampleSheet(categories: { id: string; name: string }[]): Promise<string> {
  const some = categories.slice(0, SAMPLE_CATEGORY_TRIES);
  const lists = await Promise.all(some.map((c) => fetchCategoryAttributes(c.id).catch(() => null)));
  return buildSampleSheet(some, lists);
}

/** Bulk upload: pick a sheet, see every row checked, import the valid ones as drafts. Nothing is sent to the server before "Import". */
/** The browser's folder picker: every file in the chosen folder and the folders inside it. */
const FOLDER_ATTRS = { webkitdirectory: "" } as Record<string, string>;
/** Files a folder holds that are never photos and would only clutter the "not a photo" list. */
const JUNK_FILES = new Set(["thumbs.db", ".ds_store", "desktop.ini"]);

export function ImportView() {
  const t = useTranslations("products");
  const locale = useLocale();
  const categories = useCategories();
  const sellerId = useSellerId();
  const brands = useSellerBrands(sellerId.data);
  const [stage, setStage] = useState<Stage>("pick");
  const [fileError, setFileError] = useState<RowError | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [attrFailed, setAttrFailed] = useState(false);
  // The name of each category detail as the seller reads it, so a row error says "Net quantity" (or the Hindi name), not "net_quantity".
  const [attrLabels, setAttrLabels] = useState<
    Record<string, { en: string; hi?: string | null | undefined }>
  >({});
  // Photos chosen together with the sheet are matched to products by file name (photos.ts) and added after the products are made (photo-run.ts).
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoSummary, setPhotoSummary] = useState<PhotoSummary | null>(null);
  const [phase, setPhase] = useState<"rows" | "photos">("rows");
  // The chosen files. A file that is not in our format is matched column by column (ColumnMapper), one file after the other (`mapAt` is the
  // one being matched); the tables and the matchings are kept so the seller can change them from the preview.
  const [sources, setSources] = useState<Source[]>([]);
  const [mapAt, setMapAt] = useState(0);
  const [fileName, setFileName] = useState<string | null>(null);
  // Products whose name is already in the shop (by product ref): left out unless the seller asks for them (MISSING.md 10).
  const [dups, setDups] = useState<Set<string>>(new Set());
  const [includeDups, setIncludeDups] = useState(false);
  const [dupCheck, setDupCheck] = useState<"done" | "partial" | "failed">("done");
  const pickup = usePickupAddress();
  const abort = useRef<AbortController | null>(null);
  const importId = useRef(crypto.randomUUID());

  const tv = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const msg = (e: RowError) => {
    const label = e.param ? attrLabels[e.param] : undefined;
    const value = e.code.startsWith("attribute")
      ? locale === "hi" && label?.hi
        ? label.hi
        : (label?.en ?? e.param ?? "")
      : (e.param ?? "");
    return tv(`import.errors.${e.code}`, { value });
  };

  const fail = (error: RowError, name: string | null = null) => {
    setFileError(error);
    setFileName(name);
    setStage("pick");
  };

  /** Reads the chosen files (one or several), then goes on: to the column matching of the first file that needs it, or to the check. */
  const onFiles = async (files: File[]) => {
    setFileError(null);
    setFileName(null);
    setAttrFailed(false);
    if (files.length === 0) return;
    if (!categories.data) {
      setFileError({ code: "categoriesNotLoaded" });
      return;
    }
    setStage("checking");
    const list: Source[] = [];
    for (const file of files) {
      const excel = isXlsxFile(file);
      if (file.size > (excel ? MAX_XLSX_BYTES : MAX_FILE_BYTES))
        return fail({ code: "tooBig" }, file.name);
      let text: string;
      try {
        text = excel ? await xlsxToCsv(file) : await file.text();
      } catch {
        return fail({ code: "xlsxUnreadable" }, file.name);
      }
      const table = parseCsv(text);
      if (table.length === 0) return fail({ code: "empty" }, file.name);
      if (table.length - 1 > MAX_ROWS)
        return fail({ code: "tooManyRows", param: String(MAX_ROWS) }, file.name);
      const header = table[0]!.map((h) => h.trim());
      const ours = BASE_COLUMNS.every((c) => header.includes(c));
      list.push({
        name: file.name,
        table,
        ours,
        part: ours ? { name: file.name, csv: text } : null,
        mapping: null,
      });
    }
    if (list.reduce((n, x) => n + x.table.length - 1, 0) > MAX_ROWS)
      return fail({ code: "tooManyRows", param: String(MAX_ROWS) });
    setSources(list);
    await proceed(list, 0, "pick");
  };

  /** From file `from` on: the next file that is not in our format is matched; when none is left, all files are put together and checked. */
  const proceed = async (list: Source[], from: number, back: Stage) => {
    const next = list.findIndex((x, i) => i >= from && !x.ours);
    if (next >= 0) {
      setMapAt(next);
      setStage("map");
      return;
    }
    const merged = mergeParts(list.map((x) => x.part!));
    await check(merged.csv, merged.lines, merged.sources, back);
  };

  /** Checks a sheet in our format: every value, the category details, the names already in the shop. Then the preview. */
  const check = async (
    text: string,
    lineOf?: number[],
    sourceNames: string[] | null = null,
    back: Stage = "pick",
  ) => {
    const cats = categories.data;
    if (!cats) return;
    setStage("checking");
    const parsed = parseImport(
      text,
      cats,
      brands.data?.map((b) => ({ id: b.id, name: b.name })) ?? null,
      lineOf,
    );
    if (parsed.fileError) {
      setFileError(parsed.fileError);
      setStage(back);
      return;
    }
    // with several files each row says which file it came from
    if (sourceNames) parsed.rows.forEach((r, i) => (r.source = sourceNames[i]));
    const used = [
      ...new Set(parsed.rows.map((r) => r.categoryId).filter((c): c is string => c !== null)),
    ];
    const byCategory = new Map<string, CategoryAttribute[]>();
    try {
      await Promise.all(
        used.map(async (id) => byCategory.set(id, await fetchCategoryAttributes(id))),
      );
      applyAttributes(parsed.rows, byCategory);
      const labels: Record<string, { en: string; hi?: string | null | undefined }> = {};
      for (const list of byCategory.values())
        for (const a of list) labels[a.code] = { en: a.label, hi: a.label_hi };
      setAttrLabels(labels);
    } catch {
      setAttrFailed(true);
      setStage(back);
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
    setPhase("rows");
    setPhotoSummary(null);
    setStage("running");
    const result = await runImport({
      rows: importable,
      sellerId: sellerId.data,
      importId: importId.current,
      signal: abort.current.signal,
      onProgress: (done, total) => setProgress({ done, total }),
    });
    setSummary(result);
    // the photos of the products that were really made, product by product
    const refOfLine = new Map(importable.map((r) => [r.line, r.ref]));
    const productOfRef = new Map<string, string>();
    for (const o of result.outcomes) {
      if (o.status !== "imported") continue;
      const ref = refOfLine.get(o.line);
      if (ref !== undefined && !productOfRef.has(ref)) productOfRef.set(ref, o.productId);
    }
    const titleOfRef = new Map(importable.map((r) => [r.ref, r.title]));
    const jobs = [...photoPlan.byRef]
      .filter(([ref]) => productOfRef.has(ref))
      .map(([ref, files]) => ({
        ref,
        productId: productOfRef.get(ref)!,
        title: titleOfRef.get(ref) ?? "",
        files,
      }));
    if (jobs.length > 0 && !result.cancelled) {
      const total = jobs.reduce((n, j) => n + j.files.length, 0);
      setPhase("photos");
      setProgress({ done: 0, total });
      setPhotoSummary(
        await runPhotos({
          jobs,
          sellerId: sellerId.data,
          importId: importId.current,
          signal: abort.current.signal,
          onProgress: (done, t) => setProgress({ done, total: t }),
        }),
      );
    }
    setStage("done");
  };

  const leftOut = (r: ImportRow) => !includeDups && dups.has(r.ref);
  const importable = rows.filter((r) => !leftOut(r));
  const validCount = importable.filter(isValid).length;
  const photoPlan = planPhotos(
    photoFiles,
    importable.filter(isValid).map((r) => ({
      ref: r.ref,
      label: r.ref.replace(RENAMED_REF, ""),
      skuCode: r.skuCode,
      title: r.title,
    })),
  );
  const validProducts = new Set(importable.filter(isValid).map((r) => r.ref)).size;
  const problemCount = importable.length - validCount;
  const dupProducts = new Set(rows.filter((r) => dups.has(r.ref)).map((r) => r.ref)).size;
  const rowItem = (r: ImportRow) => (
    <li
      key={r.line}
      className={`rounded-md border p-2 text-sm ${isValid(r) || leftOut(r) ? "border-border" : "border-destructive"}`}
    >
      <p className="font-medium">
        {r.source ? `${r.source} · ` : ""}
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
              void sampleSheet(categories.data)
                .then((text) => csvToXlsx(text))
                .then((b) => downloadBlob("korza-products-template.xlsx", b))
            }
          >
            {t("import.templateExcel")}
          </Button>
          <Button
            variant="outline"
            disabled={!categories.data}
            onClick={() =>
              categories.data &&
              void sampleSheet(categories.data).then((text) =>
                downloadCsv("korza-products-template.csv", text),
              )
            }
          >
            {t("import.template")}
          </Button>
        </div>
        <CategoryTemplate />
      </Card>

      {fileError ? (
        <Alert variant="error">
          {fileName ? `${fileName}: ` : ""}
          {msg(fileError)}
        </Alert>
      ) : null}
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
                multiple
                onFilesChange={(picked) => void onFiles(picked)}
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

      {stage === "map" && sources[mapAt] && categories.data ? (
        <ColumnMapper
          key={mapAt}
          table={sources[mapAt]!.table}
          categories={categories.data}
          previous={sources[mapAt]!.mapping}
          heading={
            sources.length > 1
              ? t("import.multi.fileOf", {
                  n: mapAt + 1,
                  total: sources.length,
                  name: sources[mapAt]!.name,
                })
              : undefined
          }
          autoPrefix={sources.length > 1 ? `F${mapAt + 1}-` : ""}
          onCancel={() => {
            setSources([]);
            setFileError(null);
            setStage("pick");
          }}
          onApply={({ csv, lines, mapping: used }) => {
            const next = sources.map((x, i) =>
              i === mapAt ? { ...x, part: { name: x.name, csv, lines }, mapping: used } : x,
            );
            setSources(next);
            setFileError(null);
            void proceed(next, mapAt + 1, "map");
          }}
        />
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
          {validCount > 0 ? (
            <div className="space-y-2 rounded-md border border-border p-3">
              <h3 className="text-sm font-semibold">{t("import.photos.title")}</h3>
              <p className="text-sm text-muted-foreground">{t("import.photos.help")}</p>
              <Field label={t("import.photos.label")}>
                {(control) => (
                  <FileInput
                    {...control}
                    multiple
                    accept="image/*"
                    buttonLabel={t("import.photos.choose")}
                    noFileLabel={t("import.photos.none")}
                    fileName={
                      photoFiles.length > 0
                        ? t("import.photos.chosen", { count: photoFiles.length })
                        : ""
                    }
                    onFilesChange={setPhotoFiles}
                  />
                )}
              </Field>
              {/* A whole folder (and the folders inside it) in one go; the same matching by file name follows. Computer browsers only. */}
              <FileInput
                {...FOLDER_ATTRS}
                multiple
                accept="image/*"
                buttonLabel={t("import.photos.chooseFolder")}
                fileName=""
                onFilesChange={(fs) =>
                  setPhotoFiles(fs.filter((f) => !JUNK_FILES.has(f.name.toLowerCase())))
                }
              />
              {photoFiles.length > 0 ? (
                <div className="space-y-1 text-sm" aria-live="polite">
                  <p>
                    {t("import.photos.matched", {
                      photos: photoCount(photoPlan),
                      products: photoPlan.byRef.size,
                    })}
                  </p>
                  {validProducts > photoPlan.byRef.size ? (
                    <p className="text-muted-foreground">
                      {t("import.photos.withoutPhoto", {
                        count: validProducts - photoPlan.byRef.size,
                      })}
                    </p>
                  ) : null}
                  {(
                    [
                      ["unmatched", photoPlan.unmatched],
                      ["ambiguous", photoPlan.ambiguous],
                      ["tooMany", photoPlan.tooMany],
                      ["notImage", photoPlan.notImage],
                    ] as const
                  ).map(([kind, list]) =>
                    list.length > 0 ? (
                      <details key={kind} className="rounded-md border border-border">
                        <summary className="flex min-h-12 cursor-pointer items-center px-3 font-medium">
                          {tv(`import.photos.${kind}`, { count: list.length })}
                        </summary>
                        <ul className="list-disc space-y-1 p-3 pl-8">
                          {list.slice(0, 50).map((f, i) => (
                            <li key={i}>{f.name}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null,
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
          {/* The counts and the action come before the row list, so they are not below hundreds of rows. */}
          <div className="flex flex-wrap gap-2">
            {validCount > 0 ? (
              <Button size="lg" disabled={!sellerId.data} onClick={() => void start()}>
                {t("import.start", { count: validCount })}
              </Button>
            ) : null}
            {sources.some((x) => !x.ours) ? (
              <Button
                size="lg"
                variant="outline"
                onClick={() => {
                  setRows([]);
                  setMapAt(sources.findIndex((x) => !x.ours));
                  setStage("map");
                }}
              >
                {t("import.map.change")}
              </Button>
            ) : null}
            <Button
              size="lg"
              variant="outline"
              onClick={() => {
                setRows([]);
                setSources([]);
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
          <p>
            {phase === "photos"
              ? t("import.photos.progress", { done: progress.done, total: progress.total })
              : t("import.progress", { done: progress.done, total: progress.total })}
          </p>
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
          {photoSummary ? (
            <div className="space-y-1">
              <p>
                {t("import.photos.result", {
                  photos: photoSummary.added,
                  products: photoSummary.productsWithPhoto,
                })}
              </p>
              {photoSummary.cancelled ? (
                <Alert variant="info">{t("import.photos.stopped")}</Alert>
              ) : null}
              {summary.products - photoSummary.productsWithPhoto > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("import.photos.noPhotoYet", {
                    count: summary.products - photoSummary.productsWithPhoto,
                  })}
                </p>
              ) : null}
              {photoSummary.failed > 0 ? (
                <details className="rounded-md border border-border" open>
                  <summary className="flex min-h-12 cursor-pointer items-center px-3 text-sm font-medium">
                    {t("import.photos.failed", { count: photoSummary.failed })}
                  </summary>
                  <ul className="list-disc space-y-1 p-3 pl-8 text-sm">
                    {photoSummary.results
                      .filter((r) => r.status === "failed")
                      .map((r, i) => (
                        <li key={i}>
                          {r.name} · {tv(`images.errors.${r.error ?? "unknown"}`)}
                        </li>
                      ))}
                  </ul>
                </details>
              ) : null}
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">{t("import.nextSteps")}</p>
          {summary.imported > 0 ? (
            <div className="space-y-2 rounded-md border border-border p-3">
              <p className="text-sm text-muted-foreground">{t("bulkSubmit.afterImport")}</p>
              <BulkSubmit
                ids={summary.outcomes.flatMap((o) =>
                  o.status === "imported" ? [o.productId] : [],
                )}
                label={t("bulkSubmit.sendImported", {
                  count: new Set(
                    summary.outcomes.flatMap((o) => (o.status === "imported" ? [o.productId] : [])),
                  ).size,
                })}
              />
            </div>
          ) : null}
          {summary.failed + summary.skipped > 0 ? (
            <ul className="space-y-1 text-sm">
              {rows
                .filter((r) => outcomeOf(r.line)?.status !== "imported" && outcomeOf(r.line))
                .map((r) => {
                  const o = outcomeOf(r.line)!;
                  return (
                    <li key={r.line}>
                      {r.source ? `${r.source} · ` : ""}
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
                setSources([]);
                setSummary(null);
                setPhotoFiles([]);
                setPhotoSummary(null);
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
