import { Alert, Button, Field, Input, Select, Skeleton } from "@korza/ui";
import { useLocale, useTranslations } from "use-intl";
import { attributeName, choiceName, type AttributeErrors, type RawAttributes } from "./attributes";
import type { CategoryAttribute } from "./detail-schema";

/** One input per attribute the chosen category defines. Required ones are marked; the form validates before it saves. */
export function AttributeFields({
  defs,
  loading,
  failed,
  onRetry,
  raw,
  errors,
  onChange,
  keptCount,
}: {
  defs: CategoryAttribute[];
  loading: boolean;
  failed: boolean;
  /** Reads the category's details again after a failed read. */
  onRetry?: () => void;
  raw: RawAttributes;
  errors: AttributeErrors;
  onChange: (code: string, value: string) => void;
  /** Saved values this category does not use; they stay on the product. */
  keptCount: number;
}) {
  const t = useTranslations("products");
  const locale = useLocale();
  if (loading) return <Skeleton className="h-12 w-full" />;
  if (failed)
    return (
      <Alert variant="error">
        <p>{t("attributes.loadError")}</p>
        {onRetry ? (
          <Button type="button" variant="outline" className="mt-2" onClick={onRetry}>
            {t("retry")}
          </Button>
        ) : null}
      </Alert>
    );
  if (defs.length === 0) return null;

  return (
    <fieldset className="grid grid-cols-1 gap-4 rounded-lg border border-border bg-muted/30 p-4 sm:grid-cols-2">
      <legend className="px-1 text-sm font-medium sm:col-span-2">{t("attributes.title")}</legend>
      {defs.map((d) => {
        const err = errors[d.code];
        const value = raw[d.code] ?? "";
        return (
          <Field
            key={d.code}
            label={attributeName(d, locale)}
            required={d.required}
            {...(err
              ? { error: t(err === "required" ? "attributes.required" : "attributes.invalid") }
              : {})}
          >
            {(control) =>
              d.type === "enum" || d.type === "bool" ? (
                <Select
                  size="lg"
                  {...control}
                  value={value}
                  onChange={(e) => onChange(d.code, e.target.value)}
                >
                  <option value="">{t("attributes.choose")}</option>
                  {d.type === "bool" ? (
                    <>
                      <option value="true">{t("attributes.yes")}</option>
                      <option value="false">{t("attributes.no")}</option>
                    </>
                  ) : (
                    (d.enum_values ?? []).map((o) => (
                      <option key={o} value={o}>
                        {choiceName(d, o, locale)}
                      </option>
                    ))
                  )}
                </Select>
              ) : (
                <Input
                  size="lg"
                  {...control}
                  inputMode={d.type === "number" ? "decimal" : "text"}
                  maxLength={200}
                  {...(t.has(`attributes.example.${d.code}` as never)
                    ? { placeholder: t(`attributes.example.${d.code}` as never) }
                    : {})}
                  value={value}
                  onChange={(e) => onChange(d.code, e.target.value)}
                />
              )
            }
          </Field>
        );
      })}
      {keptCount > 0 ? (
        <p className="text-sm text-muted-foreground sm:col-span-2">
          {t("attributes.kept", { count: keptCount })}
        </p>
      ) : null}
    </fieldset>
  );
}
