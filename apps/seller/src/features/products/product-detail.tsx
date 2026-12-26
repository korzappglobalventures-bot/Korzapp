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

function Actions({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const submit = useSubmitProduct();
  const change = useChangeProductStatus();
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

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null);
    try {
      await fn();
      if (done) toast({ message: done, tone: "success" });
    } catch (err) {
      setError(mapProductError(err));
    }
  };
  /** For a confirmation dialog: rethrows so the dialog stays open and shows the error. */
  const runInDialog = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null);
    try {
      await fn();
      if (done) toast({ message: done, tone: "success" });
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
        <div role="status" aria-label={t("actions.missingTitle")}>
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
      <Actions product={product} />
      {product.can_edit ? (
        <>
          <Card className="p-4">
            <h2 className="mb-3 text-base font-semibold">{t("form.title")}</h2>
            <ProductForm product={product} />
          </Card>
          <ImageSection product={product} />
          <CommissionPanel product={product} />
          <SkuSection product={product} />
          <CapacitySection product={product} />
          <StockRuleSection product={product} />
          <CustomisationSection product={product} />
        </>
      ) : (
        // A product that cannot be edited is mostly about price and stock (the daily task): they come first (products-7).
        <>
          <SkuSection product={product} />
          <CapacitySection product={product} />
          <StockRuleSection product={product} />
          <DetailsSummary product={product} />
          <AttributesSummary product={product} />
          <ImageSection product={product} />
          <CommissionPanel product={product} />
          <CustomisationSection product={product} />
        </>
      )}
    </div>
  );
}
