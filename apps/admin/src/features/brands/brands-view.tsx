import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Select,
  Skeleton,
  StatusChip,
  Textarea,
  formatDateTime,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskForbidden, DeskLoadError, isForbidden } from "../shell/admin-page";
import { mapBrandError } from "./api";
import { BrandActions } from "./brand-actions";
import { useBrandDetail, useBrands, useSetVerified } from "./hooks";
import type { Brand, BrandFilter } from "./schema";

const REASON_MIN = 5;
const REASON_MAX = 500;

function Chip({ verified, label }: { verified: boolean; label: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-sm font-medium ${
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
  const o = useTranslations("orders");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const detail = useBrandDetail(id);
  const set = useSetVerified();
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const d = detail.data;
  const b = d?.brand;
  const tooShort = reason.trim().length < REASON_MIN;
  const w3 = useTranslations("wave3AdminCatalog");
  const historyLabel = (action: string) =>
    action === "catalog.brand.verify"
      ? t("history.verify")
      : action === "catalog.brand.unverify"
        ? t("history.unverify")
        : w3.has(`brandActions.history.${action.replace("catalog.brand.", "")}` as never)
          ? w3(`brandActions.history.${action.replace("catalog.brand.", "")}` as never)
          : action;
  const productStatus = (status: string) =>
    o.has(`status.product.${status}` as never)
      ? o(`status.product.${status}` as never)
      : humaniseCode(status);

  const check = () => {
    if (!tooShort) return true;
    setShowError(true);
    requestAnimationFrame(() => reasonRef.current?.focus());
    return false;
  };
  const save = (verified: boolean) =>
    b
      ? set.mutateAsync({ id: b.id, verified, reason }).then(() => {
          setReason("");
          setShowError(false);
        })
      : Promise.resolve();

  return (
    <Card className="space-y-3 border-primary p-4" role="region" aria-label={t("review.title")}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-base font-semibold">{b?.name ?? t("review.title")}</h2>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t("review.close")}
        </Button>
      </div>
      {detail.isLoading ? <Skeleton className="h-64 w-full" /> : null}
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
            <ul className="space-y-1 text-sm">
              {d.products.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2">
                  <span>{p.title}</span>
                  <span className="text-muted-foreground">· {p.shop}</span>
                  <StatusChip machine="product" status={p.status} label={productStatus(p.status)} />
                </li>
              ))}
            </ul>
          ) : null}
          <Alert variant="info">{b.verified ? t("explain.unverify") : t("explain.verify")}</Alert>
          {b.verified && b.other_shops > 0 ? (
            <Alert variant="error">{t("explain.inUse", { shops: b.other_shops })}</Alert>
          ) : null}
          {!confirming ? <ErrorLine error={set.error} /> : null}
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
                ref={reasonRef}
                value={reason}
                maxLength={REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          {b.verified ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                set.reset();
                if (check()) setConfirming(true);
              }}
            >
              {t("review.unverify")}
            </Button>
          ) : (
            <Button
              type="button"
              loading={set.isPending}
              onClick={() => {
                if (check()) void save(true).catch(() => undefined);
              }}
            >
              {t("review.verify")}
            </Button>
          )}
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            tone="destructive"
            title={t("review.unverifyTitle", { name: b.name })}
            description={
              b.other_shops > 0
                ? t("explain.inUse", { shops: b.other_shops })
                : t("explain.unverify")
            }
            confirmLabel={t("review.unverify")}
            cancelLabel={t("review.cancel")}
            pending={set.isPending}
            error={set.error ? t(`errors.${mapBrandError(set.error)}`) : null}
            onConfirm={() => save(false)}
          />
          <BrandActions brand={b} onGone={onClose} />
          {d.history.length > 0 ? (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">{t("history.title")}</h3>
              <ul className="space-y-1 text-sm">
                {d.history.map((h, i) => (
                  <li key={`${h.at}-${i}`}>
                    <span className="text-muted-foreground">{formatDateTime(h.at, locale)}</span>{" "}
                    {historyLabel(h.action)}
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
        <p className="text-sm text-muted-foreground">
          {b.owner.kind === "platform"
            ? t("owner.platform")
            : t("owner.seller", { shop: b.owner.display_name })}
          {" · "}
          {t("rowUsage", { products: b.products })}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Chip verified={b.verified} label={b.verified ? t("verified") : t("unverified")} />
        <Button type="button" variant="outline" aria-expanded={open} onClick={onOpen}>
          {t("review.open")}
        </Button>
      </div>
    </li>
  );
}

export function BrandsView() {
  const t = useTranslations("adminBrands");
  const c = useTranslations("common.adminStates");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<BrandFilter>("pending");
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useBrands({ query, filter });
  const showSkeleton = useDelayed(list.isPending);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const filtered = query.trim() !== "" || filter !== "pending";

  if (list.isError && !list.data && isForbidden(list.error)) return <DeskForbidden />;

  return (
    <div className="space-y-4">
      {openId ? <Review key={openId} id={openId} onClose={() => setOpenId(null)} /> : null}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-start gap-3">
          <Field label={t("filters.search")} className="w-full max-w-md">
            {(ctl) => (
              <Input
                {...ctl}
                type="search"
                value={query}
                maxLength={60}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("filters.show")} className="w-full max-w-sm">
            {(ctl) => (
              <Select
                {...ctl}
                value={filter}
                onChange={(e) => setFilter(e.target.value as BrandFilter)}
              >
                <option value="pending">{t("filters.pending")}</option>
                <option value="verified">{t("filters.verified")}</option>
                <option value="platform">{t("filters.platform")}</option>
                <option value="all">{t("filters.all")}</option>
              </Select>
            )}
          </Field>
        </div>
        {list.isError && !list.data ? (
          <DeskLoadError
            title={t("errorTitle")}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : list.isPending ? (
          <div aria-busy="true" className="space-y-2">
            {showSkeleton
              ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-16 w-full" />)
              : null}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title={t("empty")}
            hint={filtered ? t("emptyFilteredHint") : t("emptyHint")}
            secondaryAction={
              filtered ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setQuery("");
                    setFilter("pending");
                  }}
                >
                  {c("clearFilters")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <ul className="space-y-2">
              {items.map((b) => (
                <Row key={b.id} b={b} open={openId === b.id} onOpen={() => setOpenId(b.id)} />
              ))}
            </ul>
            <div className="flex flex-col items-center gap-2">
              <p className="text-sm text-muted-foreground" role="status">
                {t("showing", { count: items.length, total })}
              </p>
              {list.hasNextPage ? (
                <Button
                  type="button"
                  variant="outline"
                  loading={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  {t("more")}
                </Button>
              ) : null}
              {list.isFetchNextPageError ? (
                <p role="alert" className="text-sm text-destructive">
                  {t("loadMoreFailed")}
                </p>
              ) : null}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
