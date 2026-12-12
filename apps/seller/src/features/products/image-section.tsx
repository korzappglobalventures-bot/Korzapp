import { Alert, Button, Card, Field, Input } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { env } from "../../lib/env";
import type { ProductDetail } from "./detail-schema";
import { mapProductError, type ProductErrorKey } from "./errors";
import { useAddProductImage, useRemoveProductImage } from "./hooks";
import { compressProductImage, ImageError, MAX_PRODUCT_IMAGES } from "./product-image";

/** Photos of a product. The first one is the main photo. Upload and remove only while the product can be edited. */
export function ImageSection({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const add = useAddProductImage();
  const remove = useRemoveProductImage();
  const [formId] = useState(() => crypto.randomUUID());
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState("");
  const [error, setError] = useState<
    ProductErrorKey | "imageType" | "imageTooLarge" | "fileMissing" | null
  >(null);
  const full = product.images.length >= MAX_PRODUCT_IMAGES;

  const upload = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!file) {
      setError("fileMissing");
      return;
    }
    try {
      const blob = await compressProductImage(file);
      await add.mutateAsync({
        productId: product.product_id,
        sellerId: product.seller_id,
        blob,
        alt: alt.trim() || null,
        idempotencyKey: `${formId}-${product.images.length}-${file.name}-${file.size}`,
      });
      setFile(null);
      setAlt("");
    } catch (err) {
      if (err instanceof ImageError)
        setError(err.message === "type" ? "imageType" : "imageTooLarge");
      else setError(mapProductError(err));
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("images.title")}</h2>
      {error ? <Alert variant="error">{t(`images.errors.${error}` as never)}</Alert> : null}
      {product.images.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("images.empty")}</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2">
          {product.images.map((m, i) => (
            <li key={m.id} className="space-y-1">
              <img
                src={`${env.supabaseUrl}/storage/v1/object/public/${m.path}`}
                alt={m.alt ?? product.title}
                className="aspect-square w-full rounded-md object-cover"
              />
              {i === 0 ? <p className="text-xs text-muted-foreground">{t("images.main")}</p> : null}
              {product.can_edit ? (
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={remove.isPending}
                  aria-label={`${t("images.remove")} ${i + 1}`}
                  onClick={() =>
                    void remove
                      .mutateAsync({ mediaId: m.id, idempotencyKey: `${formId}-rm-${m.id}` })
                      .catch((err) => setError(mapProductError(err)))
                  }
                >
                  {t("images.remove")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {product.can_edit && !full ? (
        <form onSubmit={(e) => void upload(e)} noValidate className="space-y-3">
          <Field label={t("images.file")} hint={t("images.hint")}>
            {(control) => (
              <input
                type="file"
                accept="image/*"
                className="h-12 w-full rounded-md border border-border bg-background py-2"
                {...control}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            )}
          </Field>
          <Field label={t("images.alt")}>
            {(control) => (
              <Input
                maxLength={200}
                {...control}
                value={alt}
                onChange={(e) => setAlt(e.target.value)}
              />
            )}
          </Field>
          <Button type="submit" size="lg" disabled={add.isPending}>
            {add.isPending ? t("images.uploading") : t("images.upload")}
          </Button>
        </form>
      ) : null}
      {product.can_edit && full ? (
        <p className="text-sm text-muted-foreground">{t("images.full")}</p>
      ) : null}
    </Card>
  );
}
