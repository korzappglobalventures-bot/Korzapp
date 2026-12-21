import { Alert, Button, Card, Field, Input, ImageOff } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { env } from "../../lib/env";
import type { ProductDetail } from "./detail-schema";
import { mapProductError, type ProductErrorKey } from "./errors";
import { useAddProductImage, useRemoveProductImage, useReorderProductImages } from "./hooks";
import { compressProductImageSet, ImageError, MAX_PRODUCT_IMAGES } from "./product-image";

type ImageErrorKey = ProductErrorKey | "imageType" | "imageTooLarge" | "fileMissing";
type FileState = {
  name: string;
  status: "queued" | "uploading" | "done" | "failed";
  error?: ImageErrorKey;
};

const errorKey = (err: unknown): ImageErrorKey =>
  err instanceof ImageError
    ? err.message === "type"
      ? "imageType"
      : "imageTooLarge"
    : mapProductError(err);

/**
 * Photos of a product. The first photo is the main one: "Make main" and the arrows change the order, "Replace" swaps a photo in place, "Remove"
 * deletes it and its file. Several files can be added at once; they go one after the other and each shows its own state. Editable products only.
 */
export function ImageSection({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const add = useAddProductImage();
  const remove = useRemoveProductImage();
  const reorder = useReorderProductImages();
  const [formId] = useState(() => crypto.randomUUID());
  const [files, setFiles] = useState<File[]>([]);
  const [alt, setAlt] = useState("");
  const [queue, setQueue] = useState<FileState[]>([]);
  const [error, setError] = useState<ImageErrorKey | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const room = MAX_PRODUCT_IMAGES - product.images.length;
  const busy =
    add.isPending ||
    remove.isPending ||
    reorder.isPending ||
    queue.some((q) => q.status === "uploading");
  const ids = product.images.map((m) => m.id);

  const upload = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (files.length === 0) {
      setError("fileMissing");
      return;
    }
    const batch = files.slice(0, Math.max(room, 0));
    const state: FileState[] = batch.map((f) => ({ name: f.name, status: "queued" }));
    if (files.length > batch.length)
      state.push(
        ...files
          .slice(batch.length)
          .map((f): FileState => ({ name: f.name, status: "failed", error: "tooManyImages" })),
      );
    setQueue(state);
    const patch = (i: number, p: Partial<FileState>) =>
      setQueue((q) => q.map((x, j) => (j === i ? { ...x, ...p } : x)));
    for (let i = 0; i < batch.length; i++) {
      const file = batch[i]!;
      patch(i, { status: "uploading" });
      try {
        const set = await compressProductImageSet(file);
        await add.mutateAsync({
          productId: product.product_id,
          sellerId: product.seller_id,
          blob: set.original,
          width: set.width,
          variants: set.variants,
          alt: alt.trim() || null,
          idempotencyKey: `${formId}-${i}-${file.name}-${file.size}`,
        });
        patch(i, { status: "done" });
      } catch (err) {
        patch(i, { status: "failed", error: errorKey(err) });
        if (batch.length === 1) setError(errorKey(err)); // a single file: the message is shown above as before
      }
    }
    setFiles([]);
    setAlt("");
  };

  const move = (from: number, to: number) => {
    const next = [...ids];
    const [m] = next.splice(from, 1);
    next.splice(to, 0, m!);
    setError(null);
    reorder
      .mutateAsync({
        productId: product.product_id,
        mediaIds: next,
        idempotencyKey: `${formId}-ro-${next.join("")}`,
      })
      .catch((err) => setError(errorKey(err)));
  };

  const replace = async (index: number, file: File | undefined) => {
    if (!file) return;
    const old = product.images[index]!;
    setError(null);
    setReplacing(old.id);
    try {
      const set = await compressProductImageSet(file);
      const grown = await add.mutateAsync({
        productId: product.product_id,
        sellerId: product.seller_id,
        blob: set.original,
        width: set.width,
        variants: set.variants,
        alt: old.alt,
        idempotencyKey: `${formId}-rp-${old.id}-${file.name}-${file.size}`,
      });
      const fresh = grown.images.find((m) => !ids.includes(m.id));
      await remove.mutateAsync({
        mediaId: old.id,
        path: old.path,
        idempotencyKey: `${formId}-rpd-${old.id}`,
      });
      if (fresh) {
        // put the new photo where the old one was
        const order = ids.filter((x) => x !== old.id);
        order.splice(index, 0, fresh.id);
        await reorder.mutateAsync({
          productId: product.product_id,
          mediaIds: order,
          idempotencyKey: `${formId}-rpo-${old.id}`,
        });
      }
    } catch (err) {
      setError(errorKey(err));
    } finally {
      setReplacing(null);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("images.title")}</h2>
      {error ? <Alert variant="error">{t(`images.errors.${error}` as never)}</Alert> : null}
      {product.images.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("images.empty")}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {product.images.map((m, i) => (
            <li key={m.id} className="space-y-1">
              {/* A leading slash is a demo file the storefront serves, not this app (same rule as the product list): show a tile, not a broken image. */}
              {m.path.startsWith("/") ? (
                <div
                  role="img"
                  aria-label={m.alt ?? product.title}
                  className="flex aspect-square w-full items-center justify-center rounded-xl bg-muted text-muted-foreground"
                >
                  <ImageOff aria-hidden="true" className="size-8" />
                </div>
              ) : (
                <img
                  src={`${env.supabaseUrl}/storage/v1/object/public/${m.path}`}
                  alt={m.alt ?? product.title}
                  className="aspect-square w-full rounded-xl object-cover"
                />
              )}
              {i === 0 ? (
                <p className="text-xs font-medium text-primary">{t("images.main")}</p>
              ) : null}
              {replacing === m.id ? (
                <p className="text-xs text-muted-foreground">{t("images.replacing")}</p>
              ) : null}
              {product.can_edit ? (
                <div className="space-y-1">
                  <div className="flex gap-1">
                    <Button
                      variant="outline"
                      className="flex-1"
                      disabled={busy || i === 0}
                      aria-label={`${t("images.moveUp")} ${i + 1}`}
                      onClick={() => move(i, i - 1)}
                    >
                      ↑
                    </Button>
                    <Button
                      variant="outline"
                      className="flex-1"
                      disabled={busy || i === ids.length - 1}
                      aria-label={`${t("images.moveDown")} ${i + 1}`}
                      onClick={() => move(i, i + 1)}
                    >
                      ↓
                    </Button>
                  </div>
                  {i > 0 ? (
                    <Button
                      variant="outline"
                      className="w-full"
                      disabled={busy}
                      aria-label={`${t("images.makeMain")} ${i + 1}`}
                      onClick={() => move(i, 0)}
                    >
                      {t("images.makeMain")}
                    </Button>
                  ) : null}
                  <label className="block">
                    <span className="sr-only">{`${t("images.replace")} ${i + 1}`}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={busy}
                      aria-label={`${t("images.replace")} ${i + 1}`}
                      className="w-full text-xs"
                      onChange={(e) => {
                        void replace(i, e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <Button
                    variant="outline"
                    className="w-full"
                    disabled={busy}
                    aria-label={`${t("images.remove")} ${i + 1}`}
                    onClick={() =>
                      void remove
                        .mutateAsync({
                          mediaId: m.id,
                          path: m.path,
                          idempotencyKey: `${formId}-rm-${m.id}`,
                        })
                        .catch((err) => setError(errorKey(err)))
                    }
                  >
                    {t("images.remove")}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {product.can_edit && room > 0 ? (
        <form onSubmit={(e) => void upload(e)} noValidate className="space-y-3">
          <Field label={t("images.file")} hint={t("images.hint", { room })}>
            {(control) => (
              <input
                type="file"
                accept="image/*"
                multiple
                className="h-12 w-full rounded-md border border-border bg-background py-2"
                {...control}
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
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
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? t("images.uploading") : t("images.upload")}
          </Button>
        </form>
      ) : null}
      {queue.length > 0 ? (
        <ul className="space-y-1 text-sm" aria-live="polite">
          {queue.map((q, i) => (
            <li
              key={`${q.name}-${i}`}
              className={q.status === "failed" ? "text-destructive" : "text-muted-foreground"}
            >
              {q.name}:{" "}
              {q.status === "failed"
                ? t(`images.errors.${q.error ?? "unknown"}` as never)
                : t(`images.state.${q.status}` as never)}
            </li>
          ))}
        </ul>
      ) : null}
      {product.can_edit && room <= 0 ? (
        <p className="text-sm text-muted-foreground">{t("images.full")}</p>
      ) : null}
    </Card>
  );
}
