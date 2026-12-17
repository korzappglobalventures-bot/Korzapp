import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  Skeleton,
  Textarea,
  formatDateTime,
  inputClassName,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { mapBrandError } from "./api";
import { useBrandDetail, useBrands, useSetVerified } from "./hooks";
import type { Brand, BrandFilter } from "./schema";

const REASON_MIN = 5;
const REASON_MAX = 500;

function Chip({ verified, label }: { verified: boolean; label: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${
        verified ? "border-success text-success" : "border-border text-muted-foreground"
      }`}
    >
      {label}
    </span>
  );
}

function ErrorLine({ error }: { error: unknown }) {
  const t = useTranslations("adminBrands");
  if (!error) return null;
  return <Alert variant="error">{t(`errors.${mapBrandError(error)}`)}</Alert>;
}

function Review({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations("adminBrands");
  const detail = useBrandDetail(id);
  const set = useSetVerified();
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  const d = detail.data;
  const b = d?.brand;
  const tooShort = reason.trim().length < REASON_MIN;

  return (
    <Card className="space-y-3 border-primary p-4" role="region" aria-label={t("review.title")}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-base font-semibold">{b?.name ?? t("review.title")}</h2>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t("review.close")}
        </Button>
      </div>
      {detail.isLoading ? <Skeleton className="h-20 w-full" /> : null}
      <ErrorLine error={detail.error} />
      {d && b ? (
        <>
          <p className="text-sm">
            {b.owner.kind === "platform"
              ? t("owner.platform")
              : t("owner.seller", { shop: b.owner.display_name })}
            {" · "}
            <Chip verified={b.verified} label={b.verified ? t("verified") : t("unverified")} />
          </p>
          <p className="text-sm text-muted-foreground">
            {t("usage", { products: b.products, live: b.live_products, shops: b.other_shops })}
          </p>
          {d.products.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-5 text-sm">
              {d.products.map((p) => (
                <li key={p.id}>
                  {p.title}{" "}
                  <span className="text-muted-foreground">
                    · {p.shop} · {p.status}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <Alert variant="info">{b.verified ? t("explain.unverify") : t("explain.verify")}</Alert>
          {b.verified && b.other_shops > 0 ? (
            <Alert variant="error">{t("explain.inUse", { shops: b.other_shops })}</Alert>
          ) : null}
          <ErrorLine error={set.error} />
          <Field
            label={t("review.reason")}
            hint={t("review.reasonHint", { min: REASON_MIN })}
            error={
              showError && tooShort ? t("review.reasonRequired", { min: REASON_MIN }) : undefined
            }
            required
          >
            {(c) => (
              <Textarea
                {...c}
                value={reason}
                maxLength={REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <Button
            type="button"
            disabled={set.isPending}
            onClick={() => {
              if (tooShort) return setShowError(true);
              set.mutate(
                { id: b.id, verified: !b.verified, reason },
                {
                  onSuccess: () => {
                    setReason("");
                    setShowError(false);
                  },
                },
              );
            }}
          >
            {b.verified ? t("review.unverify") : t("review.verify")}
          </Button>
          {d.history.length > 0 ? (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">{t("history.title")}</h3>
              <ul className="space-y-1 text-sm">
                {d.history.map((h, i) => (
                  <li key={`${h.at}-${i}`}>
                    <span className="text-muted-foreground">{formatDateTime(h.at, "en")}</span>{" "}
                    {h.action === "catalog.brand.verify"
                      ? t("history.verify")
                      : t("history.unverify")}
                    {h.by_you ? ` ${t("history.you")}` : ""}
                    {h.reason ? ` — ${h.reason}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

function Row({ b, open, onOpen }: { b: Brand; open: boolean; onOpen: () => void }) {
  const t = useTranslations("adminBrands");
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3">
      <div className="min-w-0 space-y-0.5">
        <p className="truncate font-medium">{b.name}</p>
        <p className="text-xs text-muted-foreground">
          {b.owner.kind === "platform"
            ? t("owner.platform")
            : t("owner.seller", { shop: b.owner.display_name })}
          {" · "}
          {t("rowUsage", { products: b.products })}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Chip verified={b.verified} label={b.verified ? t("verified") : t("unverified")} />
        <Button type="button" variant="secondary" aria-expanded={open} onClick={onOpen}>
          {t("review.open")}
        </Button>
      </div>
    </li>
  );
}

export function BrandsView() {
  const t = useTranslations("adminBrands");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<BrandFilter>("pending");
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useBrands({ query, filter });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;

  return (
    <div className="space-y-4">
      {openId ? <Review key={openId} id={openId} onClose={() => setOpenId(null)} /> : null}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <Field label={t("filters.search")}>
              {(c) => (
                <Input
                  {...c}
                  value={query}
                  maxLength={60}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label={t("filters.show")}>
            {(c) => (
              <select
                {...c}
                className={inputClassName}
                value={filter}
                onChange={(e) => setFilter(e.target.value as BrandFilter)}
              >
                <option value="pending">{t("filters.pending")}</option>
                <option value="verified">{t("filters.verified")}</option>
                <option value="platform">{t("filters.platform")}</option>
                <option value="all">{t("filters.all")}</option>
              </select>
            )}
          </Field>
        </div>
        {list.isLoading ? <Skeleton className="h-24 w-full" /> : null}
        <ErrorLine error={list.error} />
        {list.isSuccess ? (
          <>
            <p className="text-sm text-muted-foreground" role="status">
              {t("count", { n: total })}
            </p>
            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("empty")}</p>
            ) : (
              <ul className="space-y-2">
                {items.map((b) => (
                  <Row key={b.id} b={b} open={openId === b.id} onOpen={() => setOpenId(b.id)} />
                ))}
              </ul>
            )}
            {list.hasNextPage ? (
              <Button
                type="button"
                variant="secondary"
                disabled={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {t("more")}
              </Button>
            ) : null}
          </>
        ) : null}
      </Card>
    </div>
  );
}
