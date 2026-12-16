import { Alert, Button, Card, EmptyState, Skeleton, buttonVariants, useDelayed } from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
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

function missingLabel(key: string, t: ReturnType<typeof useTranslations>): string {
  if (key === "image") return t("actions.missing.image");
  if (key.startsWith("attribute:")) return t("actions.missing.attribute", { name: key.slice(10) });
  if (key.startsWith("price:")) return t("actions.missing.price", { sku: key.slice(6) });
  return t.has(`actions.missing.${key}` as never) ? t(`actions.missing.${key}` as never) : key;
}

/** Read-only view of the saved attributes, with the category labels where the category defines them. */
function AttributesSummary({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const defs = useCategoryAttributes(product.category.id);
  const rows = Object.entries(product.attributes).filter(
    ([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean",
  );
  if (rows.length === 0) return null;
  const label = (code: string) => defs.data?.find((d) => d.code === code)?.label ?? code;
  const show = (v: unknown) =>
    typeof v === "boolean" ? t(v ? "attributes.yes" : "attributes.no") : String(v);
  return (
    <Card className="space-y-2 p-4">
      <h2 className="text-base font-semibold">{t("attributes.title")}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([code, v]) => (
          <div key={code} className="contents">
            <dt className="text-muted-foreground">{label(code)}</dt>
            <dd>{show(v)}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function Actions({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const submit = useSubmitProduct();
  const change = useChangeProductStatus();
  const del = useDeleteProduct();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<ProductErrorKey | null>(null);
  const busy = submit.isPending || change.isPending || del.isPending;
  const canDelete = product.status === "draft" || product.status === "rejected";

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(mapProductError(err));
    }
  };
  const doChange = (action: "pause" | "resume" | "archive") =>
    run(() =>
      change.mutateAsync({
        productId: product.product_id,
        action,
        expectedVersion: product.version,
        idempotencyKey: `${formId}-${action}-${product.version}`,
      }),
    );

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("actions.title")}</h2>
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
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
              <li key={m}>{missingLabel(m, t)}</li>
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
              void run(() =>
                submit.mutateAsync({
                  productId: product.product_id,
                  expectedVersion: product.version,
                  idempotencyKey: `${formId}-submit-${product.version}-${hashOf(product.skus.length)}`,
                }),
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
        {canDelete ? (
          <Button
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            {t("actions.delete")}
          </Button>
        ) : null}
        {["draft", "rejected", "paused"].includes(product.status) ? (
          <Button
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => void doChange("archive")}
          >
            {t("actions.archive")}
          </Button>
        ) : null}
      </div>
      {canDelete && confirmDelete ? (
        <Alert variant="error">
          <p className="font-medium">{t("actions.deleteConfirm")}</p>
          <p className="text-sm">{t("actions.deleteHint")}</p>
          <div className="mt-2 flex gap-2">
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await del.mutateAsync({
                    productId: product.product_id,
                    expectedVersion: product.version,
                    idempotencyKey: `${formId}-del-${product.version}`,
                  });
                  await navigate({ to: "/products" });
                })
              }
            >
              {del.isPending ? t("actions.deleting") : t("actions.deleteYes")}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirmDelete(false)}>
              {t("actions.deleteNo")}
            </Button>
          </div>
        </Alert>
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
    const notFound = q.error.message === "not_found";
    return (
      <EmptyState
        role="alert"
        title={notFound ? t("errors.notFound") : t("errorTitle")}
        action={
          notFound ? (
            <Link to="/products" className={buttonVariants({ size: "lg" })}>
              {t("back")}
            </Link>
          ) : (
            <Button size="lg" onClick={() => void q.refetch()}>
              {t("retry")}
            </Button>
          )
        }
      />
    );
  }
  if (q.isPending) {
    return showSkeleton ? (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    ) : null;
  }
  const product = q.data;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-lg font-semibold">{product.title}</p>
        <span className="rounded-full border border-border bg-muted px-3 py-1 text-sm font-medium">
          {t(`status.${product.status}` as never)}
        </span>
      </div>
      <Actions product={product} />
      {product.can_edit ? (
        <Card className="p-4">
          <h2 className="mb-3 text-base font-semibold">{t("form.title")}</h2>
          <ProductForm product={product} />
        </Card>
      ) : (
        <AttributesSummary product={product} />
      )}
      <ImageSection product={product} />
      <CommissionPanel product={product} />
      <SkuSection product={product} />
      <CustomisationSection product={product} />
    </div>
  );
}
