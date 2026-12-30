import { Alert, Button, Field, Select, Skeleton } from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { categoryName } from "../category-tree";
import type { CategoryAttribute } from "../detail-schema";
import { useCategories, useCategoryAttributes } from "../hooks";
import { buildCategoryTemplate } from "./model";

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
export function CategoryTemplate({
  onDownload,
}: {
  onDownload: (name: string, text: string) => void;
}) {
  const t = useTranslations("products");
  const tv = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const locale = useLocale();
  const categories = useCategories();
  const [categoryId, setCategoryId] = useState("");
  const attributes = useCategoryAttributes(categoryId);
  const category = categories.data?.find((c) => c.id === categoryId);
  const list = attributes.data ?? [];

  const download = () => {
    if (!category || !attributes.data) return;
    const slug =
      category.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "category";
    onDownload(`korza-products-${slug}.csv`, buildCategoryTemplate(category, attributes.data));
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
          <Button variant="outline" disabled={!attributes.data} onClick={download}>
            {tv("import.category.download")}
          </Button>
        </div>
      )}
    </div>
  );
}
