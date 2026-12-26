import { Button, Field, FieldErrorRow, Input } from "@korza/ui";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { useSellerSearch } from "../flags/hooks";
import { useFinanceSellerSearch } from "./hooks";
import { usePermissions } from "../shell/use-nav-access";

export interface Shop {
  id: string;
  name: string;
  city?: string | null | undefined;
}

const SELLERS_VIEW = ["sellers.view"] as const;

/**
 * Pick a shop by NAME, never by a typed 36-character id (wave 1, admin-platform-2). The chosen shop's name stays on
 * screen until it is changed, so money is never recorded against a shop nobody saw.
 *
 * Staff who hold `sellers.view` search every shop (the same search as the Flags desk). Finance roles do not hold that
 * key: they search the shops past KYC by name or city through `api.admin_finance_sellers` (migration 0274; id, name and
 * city only). If that search is not available, the list falls back to the shops the finance desk already shows
 * (`known`: deposits, COD and payout requests). Reusable: another desk can pass its own `known` list.
 */
export function ShopPicker({
  label,
  hint,
  error,
  required = false,
  value,
  onChange,
  known,
}: {
  label: string;
  hint?: string | undefined;
  error?: string | null | undefined;
  required?: boolean;
  value: Shop | null;
  onChange: (shop: Shop | null) => void;
  known: readonly Shop[];
}) {
  const t = useTranslations("adminFinance");
  const listId = useId();
  const [q, setQ] = useState("");
  const perms = usePermissions(SELLERS_VIEW);
  const canSearch = perms.ready && perms.has("sellers.view");
  const term = q.trim();
  const search = useSellerSearch(canSearch && !value ? term : "");
  const financeSearch = useFinanceSellerSearch(perms.ready && !canSearch && !value ? term : "");
  // Which server search answers: the directory for `sellers.view`, otherwise the finance search; a failed one falls back to `known`.
  const serverSearch = canSearch ? search : perms.ready ? financeSearch : null;
  const server = serverSearch !== null && !serverSearch.isError;
  const local = known
    .filter((s) => s.name.toLowerCase().includes(term.toLowerCase()))
    .filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i)
    .slice(0, 8);
  const results: Shop[] = server
    ? (serverSearch?.data?.items ?? []).map((s) => ({
        id: s.seller_id,
        name: s.display_name,
        city: s.city,
      }))
    : local;
  const waiting = server && term.length >= 2 && (serverSearch?.isPending ?? false);
  const show = !value && (server ? term.length >= 2 : term.length >= 1 || known.length <= 8);

  if (value) {
    return (
      <div role="group" aria-labelledby={`${listId}-label`} className="space-y-2">
        <p id={`${listId}-label`} className="text-sm font-medium">
          {label}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
          <p className="font-medium">
            {value.name}
            {value.city ? (
              <span className="font-normal text-muted-foreground"> · {value.city}</span>
            ) : null}
          </p>
          <Button type="button" variant="ghost" onClick={() => onChange(null)}>
            {t("shopPicker.change")}
          </Button>
        </div>
        {error ? <FieldErrorRow>{error}</FieldErrorRow> : null}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Field
        label={label}
        hint={hint ?? (server ? t("shopPicker.hintSearch") : t("shopPicker.hintKnown"))}
        error={error}
        required={required}
      >
        {(c) => (
          <Input
            {...c}
            type="search"
            autoComplete="off"
            aria-controls={listId}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        )}
      </Field>
      <div id={listId} aria-live="polite">
        {show && !waiting && results.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {server || term ? t("shopPicker.none") : t("shopPicker.noKnown")}
          </p>
        ) : null}
        {show && results.length > 0 ? (
          <ul aria-label={t("shopPicker.results")} className="space-y-1">
            {results.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className="min-h-11 w-full rounded-md border border-border px-3 text-start text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  onClick={() => {
                    onChange(s);
                    setQ("");
                  }}
                >
                  <span className="font-medium">{s.name}</span>
                  {s.city ? <span className="text-muted-foreground"> · {s.city}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
