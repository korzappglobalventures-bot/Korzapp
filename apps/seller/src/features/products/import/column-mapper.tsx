import { Alert, Button, Card, Checkbox, Field, Input, Select, Skeleton } from "@korza/ui";
import { useQueries } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { fetchCategoryAttributes } from "../api";
import { categoryName } from "../category-tree";
import type { CategoryAttribute } from "../detail-schema";
import { parseCsv } from "./csv";
import {
  buildMappedCsv,
  distinctValues,
  matchChoice,
  type EnumChoices,
  guessColumns,
  initialMapping,
  loadMapping,
  MAP_FIELDS,
  mappingProblems,
  norm,
  saveMapping,
  type MapField,
  type Mapping,
} from "./mapping";

interface CategoryChoice {
  id: string;
  name: string;
  name_hi?: string | null | undefined;
  depth: number;
}

interface Props {
  /** The seller's own sheet: the first row holds the column names. */
  table: string[][];
  categories: CategoryChoice[];
  /** The matching from an earlier pass on this same sheet (the seller came back to change it). */
  previous: Mapping | null;
  /** Which file this is when several are imported together, e.g. "File 2 of 3: shop.xlsx". */
  heading?: string | undefined;
  /** Put before the product and variant codes made for rows that have none, so files imported together never make the same code. */
  autoPrefix?: string | undefined;
  onApply: (result: { csv: string; lines: number[]; mapping: Mapping }) => void;
  onCancel: () => void;
}

/** Fields that have a "use this for every product" box when the sheet has no column for them. */
const DEFAULT_INPUT: Partial<Record<MapField, "text" | "number" | "stockType" | "yesNo">> = {
  stock_qty: "number",
  hsn_code: "text",
  lead_time_days: "number",
  origin_country: "text",
  stock_type: "stockType",
  made_by_me: "yesNo",
};
const REQUIRED: readonly MapField[] = [
  "title",
  "category",
  "selling_price",
  "mrp",
  "stock_qty",
  "hsn_code",
];

const MAIN_FIELDS = MAP_FIELDS.filter((f) => REQUIRED.includes(f));
const MORE_FIELDS = MAP_FIELDS.filter((f) => !REQUIRED.includes(f));

const STOCK_TYPES = ["ready", "one_of_a_kind", "made_to_order"] as const;

/**
 * "Match your columns": the seller made their own sheet, so they say which of their columns is which field, give a value for the
 * fields their sheet does not have, and say which of our categories each of their category words means. Nothing is saved here;
 * "Check my sheet" builds a sheet in our format and the usual checks run on it.
 */
export function ColumnMapper({
  table,
  categories,
  previous,
  heading,
  autoPrefix = "",
  onApply,
  onCancel,
}: Props) {
  const t = useTranslations("products");
  const tv = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const locale = useLocale();
  const header = useMemo(() => (table[0] ?? []).map((h) => h.trim()), [table]);
  const [m, setM] = useState<Mapping>(
    () => previous ?? loadMapping(header) ?? initialMapping(table, categories),
  );
  const [remember, setRemember] = useState(true);

  const set = (fn: (draft: Mapping) => void) =>
    setM((cur) => {
      const next: Mapping = {
        columns: { ...cur.columns },
        defaults: { ...cur.defaults },
        categoryByValue: { ...cur.categoryByValue },
        categoryAll: cur.categoryAll,
        mrpSameAsPrice: cur.mrpSameAsPrice,
        valueByAttr: Object.fromEntries(
          Object.entries(cur.valueByAttr).map(([k, v]) => [k, { ...v }]),
        ),
      };
      fn(next);
      return next;
    });

  const sample = (col: number): string => {
    for (let r = 1; r < table.length; r++) {
      const v = (table[r]?.[col] ?? "").trim();
      if (v !== "") return v.length > 24 ? `${v.slice(0, 24)}…` : v;
    }
    return "";
  };
  const columnOptions = (
    <>
      <option value="">{tv("import.map.notInSheet")}</option>
      {header.map((h, i) => (
        <option key={i} value={i}>
          {h || tv("import.map.unnamedColumn", { n: i + 1 })}
          {sample(i) ? ` (${sample(i)})` : ""}
        </option>
      ))}
    </>
  );
  const colValue = (f: string) =>
    eff.columns[f] === null || eff.columns[f] === undefined ? "" : String(eff.columns[f]);
  const setCol = (f: string, v: string) =>
    set((d) => {
      d.columns[f] = v === "" ? null : Number(v);
    });

  // our categories that the sheet will use: they decide which category details (attributes) can be matched
  const catCol = m.columns["category"];
  const words = useMemo(
    () => (catCol === null || catCol === undefined ? [] : distinctValues(table, catCol)),
    [table, catCol],
  );
  const usedIds = useMemo(() => {
    const ids =
      catCol === null || catCol === undefined
        ? [m.categoryAll]
        : words.map((w) => m.categoryByValue[norm(w)] ?? "");
    return [...new Set(ids.filter((i) => i !== ""))];
  }, [catCol, words, m.categoryAll, m.categoryByValue]);
  const attrQueries = useQueries({
    queries: usedIds.map((id) => ({
      queryKey: ["category-attributes", id],
      queryFn: () => fetchCategoryAttributes(id),
      staleTime: 5 * 60_000,
    })),
  });
  const attrsLoading = attrQueries.some((q) => q.isPending);
  const attrsFailed = attrQueries.some((q) => q.isError);
  const attributes: CategoryAttribute[] = [];
  {
    const seen = new Set<string>();
    for (const q of attrQueries)
      for (const a of q.data ?? []) {
        if (seen.has(a.code)) continue;
        seen.add(a.code);
        attributes.push(a);
      }
  }

  // A category detail the seller has not touched yet gets a guessed column (never one already taken). Worked out here, not stored,
  // so the seller's own choices (m) stay the only state; "eff" is what is shown and used.
  const eff: Mapping = (() => {
    const fresh = attributes.filter((x) => !(`attribute:${x.code}` in m.columns));
    if (fresh.length === 0) return m;
    const taken = new Set(
      Object.values(m.columns).filter((v): v is number => typeof v === "number"),
    );
    const guessed = guessColumns(
      header.map((h, i) => (taken.has(i) ? "" : h)),
      fresh,
      true,
    );
    const columns = { ...m.columns };
    for (const x of fresh) columns[`attribute:${x.code}`] = guessed[`attribute:${x.code}`] ?? null;
    return { ...m, columns };
  })();

  const problems = mappingProblems(table, m);
  const codes = attributes.map((a) => a.code);
  const allowed = new Map<string, Set<string>>();
  usedIds.forEach((id, i) =>
    allowed.set(id, new Set((attrQueries[i]?.data ?? []).map((a) => a.code))),
  );
  const enums = new Map<string, EnumChoices>();
  for (const a of attributes)
    if (a.type === "enum" && a.enum_values)
      enums.set(a.code, { values: a.enum_values, hi: a.enum_values_hi });
  const missingRequiredAttr = attributes.filter(
    (a) =>
      a.required &&
      eff.columns[`attribute:${a.code}`] == null &&
      (m.defaults[`attribute:${a.code}`] ?? "").trim() === "",
  );

  const preview =
    problems.length > 0
      ? []
      : parseCsv(
          buildMappedCsv(table.slice(0, 40), eff, codes, allowed, autoPrefix, enums).csv,
        ).slice(1, 4);
  const catLabel = (id: string) => {
    const c = categories.find((x) => x.id === id);
    return c ? categoryName(c, locale) : "";
  };

  const categoryOptions = (
    <>
      <option value="">{tv("import.map.chooseCategory")}</option>
      {categories.map((c) => (
        <option key={c.id} value={c.id}>
          {"— ".repeat(Math.max(0, c.depth - 1))}
          {categoryName(c, locale)}
        </option>
      ))}
    </>
  );

  const apply = () => {
    const { csv, lines } = buildMappedCsv(table, eff, codes, allowed, autoPrefix, enums);
    if (remember) saveMapping(header, eff);
    onApply({ csv, lines, mapping: eff });
  };

  const defaultControl = (f: MapField) => {
    const kind = DEFAULT_INPUT[f];
    if (!kind) return null;
    const label = tv("import.map.forEveryProduct", { field: tv(`import.map.field.${f}`) });
    const value = m.defaults[f] ?? "";
    const setDefault = (v: string) =>
      set((d) => {
        d.defaults[f] = v;
      });
    return (
      <Field label={label} className="mt-1">
        {(control) =>
          kind === "stockType" ? (
            <Select {...control} value={value} onChange={(e) => setDefault(e.target.value)}>
              {STOCK_TYPES.map((s) => (
                <option key={s} value={s}>
                  {tv(`import.map.stockType.${s}`)}
                </option>
              ))}
            </Select>
          ) : kind === "yesNo" ? (
            <Select {...control} value={value} onChange={(e) => setDefault(e.target.value)}>
              <option value="no">{tv("import.map.no")}</option>
              <option value="yes">{tv("import.map.yes")}</option>
            </Select>
          ) : (
            <Input
              {...control}
              inputMode={kind === "number" ? "numeric" : "text"}
              value={value}
              onChange={(e) => setDefault(e.target.value)}
            />
          )
        }
      </Field>
    );
  };

  const requiredAttrs = attributes.filter((a) => a.required);
  const optionalAttrs = attributes.filter((a) => !a.required);

  const fieldItem = (f: MapField) => {
    const unmapped = m.columns[f] === null || m.columns[f] === undefined;
    return (
      <li key={f} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-2">
        <Field label={tv(`import.map.field.${f}`)} required={REQUIRED.includes(f) && f !== "mrp"}>
          {(control) => (
            <Select {...control} value={colValue(f)} onChange={(e) => setCol(f, e.target.value)}>
              {columnOptions}
            </Select>
          )}
        </Field>
        {unmapped && f === "category" ? (
          <Field label={tv("import.map.categoryForAll")} className="mt-1">
            {(control) => (
              <Select
                {...control}
                value={m.categoryAll}
                onChange={(e) =>
                  set((d) => {
                    d.categoryAll = e.target.value;
                  })
                }
              >
                {categoryOptions}
              </Select>
            )}
          </Field>
        ) : null}
        {unmapped && f === "mrp" ? (
          <div className="mt-1">
            <Checkbox
              label={tv("import.map.mrpSame")}
              checked={m.mrpSameAsPrice}
              onChange={(e) =>
                set((d) => {
                  d.mrpSameAsPrice = e.target.checked;
                })
              }
            />
          </div>
        ) : null}
        {unmapped && f === "product_ref" ? (
          <p className="text-xs text-muted-foreground sm:col-span-2">{tv("import.map.autoRef")}</p>
        ) : null}
        {unmapped && f === "sku_code" ? (
          <p className="text-xs text-muted-foreground sm:col-span-2">{tv("import.map.autoSku")}</p>
        ) : null}
        {unmapped ? defaultControl(f) : null}
      </li>
    );
  };

  const attrItem = (a: CategoryAttribute) => {
    const f = `attribute:${a.code}`;
    const unmapped = eff.columns[f] === null || eff.columns[f] === undefined;
    const label = locale === "hi" && a.label_hi ? a.label_hi : a.label;
    const dv = m.defaults[f] ?? "";
    const setDefault = (v: string) =>
      set((d) => {
        d.defaults[f] = v;
      });
    const col = eff.columns[f];
    const def = enums.get(a.code);
    const unknownWords =
      def && col !== null && col !== undefined
        ? distinctValues(table, col).filter((w) => matchChoice(w, def) === null)
        : [];
    return (
      <li key={a.code} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-2">
        <Field label={label} required={a.required}>
          {(control) => (
            <Select {...control} value={colValue(f)} onChange={(e) => setCol(f, e.target.value)}>
              {columnOptions}
            </Select>
          )}
        </Field>
        {unmapped ? (
          <Field label={tv("import.map.forEveryProduct", { field: label })} className="mt-1">
            {(control) =>
              a.type === "enum" ? (
                <Select {...control} value={dv} onChange={(e) => setDefault(e.target.value)}>
                  <option value="">{tv("import.map.leaveEmpty")}</option>
                  {(a.enum_values ?? []).map((o, i) => (
                    <option key={o} value={o}>
                      {locale === "hi" && a.enum_values_hi?.[i]
                        ? `${o} (${a.enum_values_hi[i]})`
                        : o}
                    </option>
                  ))}
                </Select>
              ) : a.type === "bool" ? (
                <Select {...control} value={dv} onChange={(e) => setDefault(e.target.value)}>
                  <option value="">{tv("import.map.leaveEmpty")}</option>
                  <option value="yes">{tv("import.map.yes")}</option>
                  <option value="no">{tv("import.map.no")}</option>
                </Select>
              ) : (
                <Input
                  {...control}
                  inputMode={a.type === "number" ? "decimal" : "text"}
                  value={dv}
                  onChange={(e) => setDefault(e.target.value)}
                />
              )
            }
          </Field>
        ) : null}
        {unknownWords.length > 0 && def ? (
          <div className="space-y-2 sm:col-span-2">
            <p className="text-xs text-muted-foreground">
              {tv("import.map.valuesHelp", { field: label })}
            </p>
            {unknownWords.map((w) => (
              <Field key={norm(w)} label={tv("import.map.wordLabel", { word: w })}>
                {(control) => (
                  <Select
                    {...control}
                    value={m.valueByAttr[f]?.[norm(w)] ?? ""}
                    onChange={(e) =>
                      set((d) => {
                        const own = { ...(d.valueByAttr[f] ?? {}) };
                        if (e.target.value === "") delete own[norm(w)];
                        else own[norm(w)] = e.target.value;
                        d.valueByAttr[f] = own;
                      })
                    }
                  >
                    <option value="">{tv("import.map.valueNone")}</option>
                    {def.values.map((o, i) => (
                      <option key={o} value={o}>
                        {locale === "hi" && def.hi?.[i] ? `${o} (${def.hi[i]})` : o}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ))}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        {heading ? <p className="text-sm font-medium text-primary">{heading}</p> : null}
        <h2 className="text-base font-semibold">{tv("import.map.title")}</h2>
        <p className="text-sm text-muted-foreground">{tv("import.map.help")}</p>
        <ul className="space-y-3">{MAIN_FIELDS.map(fieldItem)}</ul>
        <details className="rounded-md border border-border">
          <summary className="flex min-h-12 cursor-pointer items-center px-3 text-sm font-medium">
            {tv("import.map.moreFields")}
          </summary>
          <ul className="space-y-3 p-3">{MORE_FIELDS.map(fieldItem)}</ul>
        </details>
      </Card>

      {catCol !== null && catCol !== undefined ? (
        <Card className="space-y-3 p-4">
          <h2 className="text-base font-semibold">{tv("import.map.wordsTitle")}</h2>
          <p className="text-sm text-muted-foreground">{tv("import.map.wordsHelp")}</p>
          {words.length === 0 ? (
            <Alert variant="error">{tv("import.map.noWords")}</Alert>
          ) : (
            <ul className="space-y-2">
              {words.map((w) => (
                <li key={norm(w)}>
                  <Field label={tv("import.map.wordLabel", { word: w })}>
                    {(control) => (
                      <Select
                        {...control}
                        value={m.categoryByValue[norm(w)] ?? ""}
                        onChange={(e) =>
                          set((d) => {
                            if (e.target.value === "") delete d.categoryByValue[norm(w)];
                            else d.categoryByValue[norm(w)] = e.target.value;
                          })
                        }
                      >
                        {categoryOptions}
                      </Select>
                    )}
                  </Field>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {usedIds.length > 0 ? (
        <Card className="space-y-3 p-4">
          <h2 className="text-base font-semibold">{tv("import.map.attrTitle")}</h2>
          <p className="text-sm text-muted-foreground">{tv("import.map.attrHelp")}</p>
          {attrsLoading ? <Skeleton className="h-16 w-full" /> : null}
          {attrsFailed ? <Alert variant="error">{tv("import.attributesFailed")}</Alert> : null}
          {!attrsLoading && attributes.length === 0 && !attrsFailed ? (
            <p className="text-sm text-muted-foreground">{tv("import.map.attrNone")}</p>
          ) : null}
          <ul className="space-y-3">{requiredAttrs.map(attrItem)}</ul>
          {optionalAttrs.length > 0 ? (
            <details className="rounded-md border border-border">
              <summary className="flex min-h-12 cursor-pointer items-center px-3 text-sm font-medium">
                {tv("import.map.moreAttrs", { count: optionalAttrs.length })}
              </summary>
              <ul className="space-y-3 p-3">{optionalAttrs.map(attrItem)}</ul>
            </details>
          ) : null}
        </Card>
      ) : null}

      {preview.length > 0 ? (
        <Card className="space-y-2 p-4">
          <h2 className="text-base font-semibold">{tv("import.map.previewTitle")}</h2>
          <ul className="space-y-1 text-sm">
            {preview.map((r, i) => (
              <li key={i} className="rounded-md bg-muted/40 p-2">
                <span className="font-medium">{r[1]}</span> · {catLabel(r[2] ?? "") || "—"} · ₹
                {r[11]} (MRP ₹{r[10]}) · {tv("import.map.qty")} {r[12] || "—"}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card className="space-y-3 p-4">
        {problems.length > 0 ? (
          <Alert variant="error">
            <p className="font-medium">{tv("import.map.stillNeeded")}</p>
            <ul className="list-disc pl-5">
              {problems.map((p) => (
                <li key={p}>{tv(`import.map.problem.${p}`)}</li>
              ))}
            </ul>
          </Alert>
        ) : null}
        {problems.length === 0 && missingRequiredAttr.length > 0 ? (
          <Alert variant="info">
            {tv("import.map.attrRequiredNote", { count: missingRequiredAttr.length })}
          </Alert>
        ) : null}
        <Checkbox
          label={tv("import.map.remember")}
          checked={remember}
          onChange={(e) => setRemember(e.target.checked)}
        />
        <div className="flex flex-wrap gap-2">
          <Button disabled={problems.length > 0 || attrsLoading} onClick={apply}>
            {tv("import.map.check")}
          </Button>
          <Button variant="outline" onClick={onCancel}>
            {tv("import.choose")}
          </Button>
        </div>
      </Card>
    </div>
  );
}
