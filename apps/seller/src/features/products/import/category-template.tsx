import { Alert, Button, Field, Select, Skeleton } from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { categoryName } from "../category-tree";
import type { CategoryAttribute } from "../detail-schema";
import { useCategories, useCategoryAttributes } from "../hooks";
import { downloadBlob, downloadCsv } from "./download";
import { BASE_COLUMNS, buildCategoryTemplate } from "./model";
import { csvToXlsx } from "./xlsx";

/** The base columns that get a line in the help sheet of the Excel file (the others are explained on the screen). */
const HELP_BASE = [
  "product_ref",
  "title",
  "category",
  "stock_type",
  "made_by_me",
  "mrp",
  "selling_price",
  "stock_qty",
] as const satisfies readonly (typeof BASE_COLUMNS)[number][];

/** The label a seller reads: the Hindi one when the app is in Hindi and one exists. */
function attributeLabel(a: CategoryAttribute, locale: string): string {
  return locale === "hi" && a.label_hi ? a.label_hi : a.label;
}

function choices(a: CategoryAttribute, locale: string): string[] {
  const hi = locale === "hi" ? a.enum_values_hi : null;
  const base = a.enum_values ?? [];
  // The sheet must hold the stored (English) word; the Hindi word is shown next to it as help.
  return base.map((v, i) => (hi?.[i] && hi[i] !== v ? `${v} (${hi[i]})` : v));
}

/**
 * The sheet of one category: the seller picks a category (grocery, clothes, jewellery ...), sees the columns that category
 * needs (required ones first) and downloads a sheet with exactly those columns and example rows.
 */
export function CategoryTemplate() {
  const t = useTranslations("products");
  const tv = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const locale = useLocale();
  const categories = useCategories();
  const [categoryId, setCategoryId] = useState("");
  const attributes = useCategoryAttributes(categoryId);
  const category = categories.data?.find((c) => c.id === categoryId);
  const list = attributes.data ?? [];

  const fileName = (ext: string) => {
    const slug =
      (category?.name ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "category";
    return `korza-products-${slug}.${ext}`;
  };
  const download = () => {
    if (!category || !attributes.data) return;
    downloadCsv(fileName("csv"), buildCategoryTemplate(category, attributes.data));
  };
  const downloadExcel = async () => {
    if (!category || !attributes.data) return;
    const need = (r: boolean) =>
      r ? tv("import.category.required") : tv("import.category.optional");
    const rows = [
      [tv("import.help.column"), tv("import.help.needed"), tv("import.help.write")],
      ...HELP_BASE.map((c) => [c, need(true), tv(`import.help.base.${c}`)]),
      ...attributes.data.map((a) => [
        `attribute:${a.code}`,
        need(a.required),
        [
          attributeLabel(a, locale),
          a.type === "enum" ? choices(a, locale).join(", ") : "",
          a.type === "bool" ? tv("import.category.yesNo") : "",
          a.type === "number" ? tv("import.category.number") : "",
        ]
          .filter((x) => x !== "")
          .join(" · "),
      ]),
    ];
    const blob = await csvToXlsx(buildCategoryTemplate(category, attributes.data), {
      name: tv("import.help.sheet"),
      rows,
    });
    downloadBlob(fileName("xlsx"), blob);
  };

  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      <h3 className="text-sm font-semibold">{tv("import.category.title")}</h3>
      <p className="text-sm text-muted-foreground">{tv("import.category.help")}</p>
      <Field label={tv("import.category.label")}>
        {(control) => (
          <Select
            size="lg"
            {...control}
            value={categoryId}
            disabled={!categories.data}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">{tv("import.category.placeholder")}</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {"— ".repeat(Math.max(0, c.depth - 1))}
                {categoryName(c, locale)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {categoryId === "" ? null : attributes.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : attributes.isError ? (
        <Alert variant="error">{tv("import.category.failed")}</Alert>
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-medium">{tv("import.category.columns")}</p>
          {list.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tv("import.category.none")}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {list.map((a) => (
                <li key={a.code} className="rounded-md bg-muted/40 p-2">
                  <span className="font-medium">{attributeLabel(a, locale)}</span>{" "}
                  <span className={a.required ? "text-destructive" : "text-muted-foreground"}>
                    · {a.required ? tv("import.category.required") : tv("import.category.optional")}
                  </span>
                  <p className="text-xs text-muted-foreground">
                    <code>attribute:{a.code}</code>
                    {a.type === "enum" && (a.enum_values?.length ?? 0) > 0
                      ? ` · ${tv("import.category.choices")}: ${choices(a, locale).join(", ")}`
                      : a.type === "bool"
                        ? ` · ${tv("import.category.yesNo")}`
                        : a.type === "number"
                          ? ` · ${tv("import.category.number")}`
                          : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">{tv("import.category.deleteExamples")}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!attributes.data} onClick={() => void downloadExcel()}>
              {tv("import.category.downloadExcel")}
            </Button>
            <Button variant="outline" disabled={!attributes.data} onClick={download}>
              {tv("import.category.download")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
