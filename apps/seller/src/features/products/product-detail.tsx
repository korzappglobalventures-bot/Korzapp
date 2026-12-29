import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  FormMessage,
  NotFoundState,
  Skeleton,
  StatusChip,
  buttonVariants,
  useDelayed,
} from "@korza/ui";
import { useSellerToast } from "../shell/seller-page";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { attributeName, choiceName } from "./attributes";
import type { ProductDetail } from "./detail-schema";
import { hashOf, mapProductError, type ProductErrorKey } from "./errors";
import {
  useCategoryAttributes,
  useChangeProductStatus,
  useUndoProductStatus,
  useDeleteProduct,
  useProduct,
  useSubmitProduct,
} from "./hooks";
import { ProductForm } from "./product-form";
import { ImageSection } from "./image-section";
import { CustomisationSection } from "./customisation-section";
import { SkuSection } from "./sku-section";
import { CommissionPanel } from "./commission-panel";
import { CapacitySection } from "./capacity-section";
import { StockRuleSection } from "./stock-rule-section";
import { CodSection } from "./cod-section";

function missingLabel(
  key: string,
  t: ReturnType<typeof useTranslations>,
  attributeLabel: (code: string) => string | undefined,
): string {
  if (key === "image") return t("actions.missing.image");
  if (key.startsWith("attribute:")) {
    // the category's label for the attribute, never its code
    const name = attributeLabel(key.slice(10));
    return name ? t("actions.missing.attribute", { name }) : t("actions.missing.attributeUnknown");
  }
  if (key.startsWith("price:")) return t("actions.missing.price", { sku: key.slice(6) });
  // a code this screen does not know is never printed raw (products-15)
  return t.has(`actions.missing.${key}` as never)
    ? t(`actions.missing.${key}` as never)
    : t("actions.missing.other");
}

/** Read-only view of the saved attributes, with the category labels where the category defines them. */
function AttributesSummary({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const locale = useLocale();
  const defs = useCategoryAttributes(product.category.id);
  const rows = Object.entries(product.attributes).filter(
    ([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean",
  );
  if (rows.length === 0) return null;
  const label = (code: string) => {
    const d = defs.data?.find((x) => x.code === code);
    return d ? attributeName(d, locale) : code;
  };
  const show = (code: string, v: unknown) => {
    if (typeof v === "boolean") return t(v ? "attributes.yes" : "attributes.no");
    const d = defs.data?.find((x) => x.code === code);
    return d && typeof v === "string" ? choiceName(d, v, locale) : String(v);
  };
  return (
    <Card className="space-y-2 p-4">
      <h2 className="text-base font-semibold">{t("attributes.title")}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([code, v]) => (
          <div key={code} className="contents">
            <dt className="text-muted-foreground">{label(code)}</dt>
            <dd>{show(code, v)}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** What was sent for review, read only, when the product cannot be edited (live, in review, paused, archived). */
function DetailsSummary({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const rows: [string, string][] = [
    [t("form.category"), product.category.name],
    [t("form.brand"), product.brand?.name ?? t("form.brandNone")],
    [t("form.hsn"), product.hsn_code],
    [t("summary.origin"), product.origin_country],
    [t("summary.maker"), t(product.is_maker_made ? "attributes.yes" : "attributes.no")],
  ];
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("form.title")}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1 text-sm">
        <p className="text-muted-foreground">{t("form.description")}</p>
        <p className="whitespace-pre-wrap break-words">
          {product.description?.trim() ? product.description : t("summary.noDescription")}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">{t("summary.locked")}</p>
    </Card>
  );
}

/** Mobile only (the desktop right rail is already sticky): a bar pinned to the bottom of the screen while
 * editing a draft or rejected product, so the publish progress and a jump back to it are visible without
 * scrolling all the way up through a long product form. */
function MobilePublishBar({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const count = product.missing.length;
  return (
    <div
      data-testid="product-publish-bar"
      className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 -mx-4 border-t border-border bg-background/95 p-3 backdrop-blur lg:hidden"
    >
      <a href="#section-publish" className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium">
          {count > 0 ? t("mobileBar.missing", { count }) : t("mobileBar.ready")}
        </span>
        <span className="shrink-0 text-primary underline-offset-4 hover:underline">
          {t("mobileBar.goToPublish")}
        </span>
      </a>
    </div>
  );
}

function Actions({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const submit = useSubmitProduct();
  const change = useChangeProductStatus();
  const undoStatus = useUndoProductStatus();
  const del = useDeleteProduct();
  const navigate = useNavigate();
  const { toast } = useSellerToast();
  const locale = useLocale();
  const defs = useCategoryAttributes(product.category.id);
  const attributeLabel = (code: string) => {
    const d = defs.data?.find((x) => x.code === code);
    return d ? attributeName(d, locale) : undefined;
  };
  const [formId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<ProductErrorKey | null>(null);
  const busy = submit.isPending || change.isPending || del.isPending;
  const canDelete = product.status === "draft" || product.status === "rejected";

  /** The success toast of a pause or archive carries "Undo" (migration 0284): it takes the change back if nothing else touched the product. */
  const announce = (done: string, result: unknown, undoable: boolean) => {
    const version = (result as { version?: number } | null)?.version;
    if (!undoable || typeof version !== "number") {
      toast({ message: done, tone: "success" });
      return;
    }
    toast({
      message: done,
      tone: "success",
      duration: 8000,
      action: {
        label: t("actions.undo"),
        onClick: () => {
          undoStatus
            .mutateAsync({
              productId: product.product_id,
              expectedVersion: version,
              idempotencyKey: `${formId}-undo-${version}`,
            })
            .then(() => toast({ message: t("actions.undone"), tone: "success" }))
            .catch(() => toast({ message: t("actions.undoFailed"), tone: "error" }));
        },
      },
    });
  };
  const run = async (fn: () => Promise<unknown>, done?: string, undoable = false) => {
    setError(null);
    try {
      const result = await fn();
      if (done) announce(done, result, undoable);
    } catch (err) {
      setError(mapProductError(err));
    }
  };
  /** For a confirmation dialog: rethrows so the dialog stays open and shows the error. */
  const runInDialog = async (fn: () => Promise<unknown>, done?: string, undoable = false) => {
    setError(null);
    try {
      const result = await fn();
      if (done) announce(done, result, undoable);
    } catch (err) {
      setError(mapProductError(err));
      throw err;
    }
  };
  const changeArgs = (action: "pause" | "resume" | "archive") => ({
    productId: product.product_id,
    action,
    expectedVersion: product.version,
    idempotencyKey: `${formId}-${action}-${product.version}`,
  });
  const doChange = (action: "pause" | "resume") =>
    run(
      () => change.mutateAsync(changeArgs(action)),
      action === "pause" ? t("actions.pausedToast") : t("actions.sent"),
      action === "pause",
    );
  const canArchive = ["draft", "rejected", "paused"].includes(product.status);
  const errorText = error ? t(`errors.${error}` as never) : null;

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("actions.title")}</h2>
      {product.status === "rejected" && product.review_reason ? (
        <Alert variant="error">{t("actions.rejected", { reason: product.review_reason })}</Alert>
      ) : null}
      {product.status === "in_review" ? (
        <Alert variant="info">{t("actions.inReview")}</Alert>
      ) : null}
      {product.status === "published" ? <Alert variant="success">{t("actions.live")}</Alert> : null}
      {product.status === "paused" ? <Alert variant="info">{t("actions.paused")}</Alert> : null}
      {product.status === "archived" ? <Alert variant="info">{t("actions.archived")}</Alert> : null}
      {(product.status === "draft" || product.status === "rejected") &&
      product.missing.length > 0 ? (
        <div
          role="status"
          aria-label={t("actions.missingTitle")}
          className="rounded-lg border border-border bg-muted/40 p-3"
        >
          <p className="text-sm font-medium">{t("actions.missingTitle")}</p>
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {product.missing.map((m) => (
              <li key={m}>{missingLabel(m, t, attributeLabel)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {product.status === "draft" || product.status === "rejected" ? (
          <Button
            size="lg"
            disabled={busy || !product.can_submit}
            onClick={() =>
              void run(
                () =>
                  submit.mutateAsync({
                    productId: product.product_id,
                    expectedVersion: product.version,
                    idempotencyKey: `${formId}-submit-${product.version}-${hashOf(product.skus.length)}`,
                  }),
                t("actions.sent"),
              )
            }
          >
            {submit.isPending ? t("actions.submitting") : t("actions.submit")}
          </Button>
        ) : null}
        {product.status === "published" ? (
          <Button
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => void doChange("pause")}
          >
            {t("actions.pause")}
          </Button>
        ) : null}
        {product.status === "paused" ? (
          <Button
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => void doChange("resume")}
          >
            {t("actions.resume")}
          </Button>
        ) : null}
      </div>
      <FormMessage tone="error">{errorText}</FormMessage>
      {canDelete || canArchive ? (
        // A quiet area of its own, apart from the publish action (DESIGN 2.4, 3.5); each act asks first.
        <div className="space-y-2 border-t border-border pt-3">
          <h3 className="text-sm font-medium text-muted-foreground">{t("actions.removeTitle")}</h3>
          <div className="flex flex-wrap gap-2">
            {canArchive ? (
              <ConfirmDialog
                trigger={
                  <Button size="lg" variant="outline" disabled={busy}>
                    {t("actions.archive")}
                  </Button>
                }
                title={t("actions.archiveConfirm")}
                description={t("actions.archiveHint")}
                confirmLabel={t("actions.archiveYes")}
                pendingLabel={t("actions.archiving")}
                cancelLabel={t("actions.deleteNo")}
                tone="destructive"
                onConfirm={() =>
                  runInDialog(
                    () => change.mutateAsync(changeArgs("archive")),
                    t("actions.archivedToast"),
                    true,
                  )
                }
                error={errorText}
              />
            ) : null}
            {canDelete ? (
              <ConfirmDialog
                trigger={
                  <Button size="lg" variant="outline" disabled={busy}>
                    {t("actions.delete")}
                  </Button>
                }
                title={t("actions.deleteConfirm")}
                description={t("actions.deleteHint")}
                confirmLabel={t("actions.deleteYes")}
                pendingLabel={t("actions.deleting")}
                cancelLabel={t("actions.deleteNo")}
                tone="destructive"
                onConfirm={() =>
                  runInDialog(async () => {
                    await del.mutateAsync({
                      productId: product.product_id,
                      expectedVersion: product.version,
                      idempotencyKey: `${formId}-del-${product.version}`,
                    });
                    await navigate({ to: "/products" });
                  })
                }
                error={errorText}
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </Card>
  );
}

/** /products/$productId: edit fields, variants with price and stock, and the publish actions. */
export function ProductDetailView({ productId }: { productId: string }) {
  const t = useTranslations("products");
  const q = useProduct(productId);
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError) {
    if (q.error.message === "not_found") {
      return (
        <NotFoundState
          headingLevel={1}
          title={t("errors.notFound")}
          back={
            <Link to="/products" className={buttonVariants({ variant: "outline", size: "lg" })}>
              {t("back")}
            </Link>
          }
        />
      );
    }
    return (
      <ErrorState
        headingLevel={1}
        title={t("errors.productLoadTitle")}
        hint={t("errorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  if (q.isPending) {
    return (
      <div className="space-y-3" aria-busy="true">
        <h1 className="sr-only">{t("pageTitle")}</h1>
        {showSkeleton ? (
          <>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-48 w-full" />
          </>
        ) : null}
      </div>
    );
  }
  const product = q.data;
  const sectionClass = "scroll-mt-6";
  const jump: [string, string][] = [
    ["section-details", t("jump.details")],
    ["section-photos", t("jump.photos")],
    ["section-variants", t("jump.variants")],
    ["section-rules", t("jump.rules")],
  ];
  return (
    <div className="space-y-4">
      {/* The product's name is the page heading (one h1 per screen). */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <h1 className="text-2xl font-semibold break-words">{product.title}</h1>
        <StatusChip
          machine="product"
          status={product.status}
          label={t(`status.${product.status}` as never)}
          fallbackLabel={t("statusUnknown")}
          className="self-start"
        />
      </div>
      {product.can_edit && (product.status === "draft" || product.status === "rejected") ? (
        <MobilePublishBar product={product} />
      ) : null}
      {/* The actions stay first in the page order (phones and screen readers); on a wide screen they sit in a sticky right rail. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div
          id="section-publish"
          className="scroll-mt-6 space-y-4 lg:sticky lg:top-6 lg:col-span-4 lg:col-start-9 lg:row-start-1 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto"
        >
          <Actions product={product} />
          {product.can_edit ? (
            <nav
              aria-label={t("jump.title")}
              className="hidden rounded-2xl border border-border bg-card p-4 lg:block"
            >
              <p className="mb-2 text-sm font-medium text-muted-foreground">{t("jump.title")}</p>
              <ul className="space-y-1 text-sm">
                {jump.map(([id, label]) => (
                  <li key={id}>
                    <a href={`#${id}`} className="text-primary underline-offset-4 hover:underline">
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </div>
        {product.can_edit ? (
          <div className="space-y-4 lg:col-span-8 lg:col-start-1 lg:row-start-1">
            <div id="section-details" className={sectionClass}>
              <Card className="p-4">
                <h2 className="mb-3 text-base font-semibold">{t("form.title")}</h2>
                <ProductForm product={product} />
              </Card>
            </div>
            <div id="section-photos" className={sectionClass}>
              <ImageSection product={product} />
            </div>
            <CommissionPanel product={product} />
            <div id="section-variants" className={sectionClass}>
              <SkuSection product={product} />
            </div>
            <div id="section-rules" className={`${sectionClass} space-y-4`}>
              <CapacitySection product={product} />
              <StockRuleSection product={product} />
              <CodSection product={product} />
            </div>
            <CustomisationSection product={product} />
          </div>
        ) : (
          // A product that cannot be edited is mostly about price and stock (the daily task): they come first (products-7).
          <div className="space-y-4 lg:col-span-8 lg:col-start-1 lg:row-start-1">
            <SkuSection product={product} />
            <CapacitySection product={product} />
            <StockRuleSection product={product} />
            <CodSection product={product} />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:items-start">
              <DetailsSummary product={product} />
              <AttributesSummary product={product} />
            </div>
            <ImageSection product={product} />
            <CommissionPanel product={product} />
            <CustomisationSection product={product} />
          </div>
        )}
      </div>
    </div>
  );
}
