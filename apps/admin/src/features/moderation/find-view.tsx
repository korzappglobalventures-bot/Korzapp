import { Card, EmptyState, Field, Input, Skeleton, StatusChip, humaniseCode } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useFindProducts } from "./hooks";

/** Finds a published, paused or in-review product by its title, to open it (and take it down) from the review page. */
export function FindView() {
  const t = useTranslations("wave3AdminCatalog");
  const o = useTranslations("orders");
  const [query, setQuery] = useState("");
  const q = useFindProducts(query);
  const ready = query.trim().length >= 2;
  const status = (s: string) =>
    o.has(`status.product.${s}` as never) ? o(`status.product.${s}` as never) : humaniseCode(s);
  return (
    <div className="space-y-4">
      <Card className="space-y-2 p-4">
        <Field label={t("find.label")} hint={t("find.hint")}>
          {(c) => (
            <Input
              {...c}
              type="search"
              value={query}
              maxLength={60}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
        </Field>
      </Card>
      {!ready ? (
        <p className="text-sm text-muted-foreground">{t("find.start")}</p>
      ) : q.isError ? (
        <DeskQueryError
          error={q.error}
          title={t("find.errorTitle")}
          onRetry={() => void q.refetch()}
          retrying={q.isRefetching}
        />
      ) : q.isPending ? (
        <div aria-busy="true" className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : q.data.length === 0 ? (
        <EmptyState title={t("find.empty")} hint={t("find.emptyHint")} />
      ) : (
        <ul className="space-y-2">
          {q.data.map((p) => (
            <li key={p.product_id}>
              <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <Link
                    to="/moderation/$productId"
                    params={{ productId: p.product_id }}
                    className="inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline"
                  >
                    {p.title}
                  </Link>
                  <p className="text-sm text-muted-foreground">{p.seller.display_name}</p>
                </div>
                <StatusChip machine="product" status={p.status} label={status(p.status)} />
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
