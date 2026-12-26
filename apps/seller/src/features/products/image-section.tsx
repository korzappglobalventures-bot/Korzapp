import {
  Button,
  Card,
  ChevronLeft,
  ChevronRight,
  ConfirmDialog,
  Field,
  FileInput,
  FormMessage,
  Input,
  ImageOff,
  focusFirstInvalid,
} from "@korza/ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSellerToast } from "../shell/seller-page";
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

/** How long a removed photo waits before it is really deleted, and how long "Undo" stays on screen. */
export const photoUndo = { ms: 8000 };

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
  // Upload errors sit by Upload photo; errors of a photo's own buttons sit under the photos.
  const [uploadError, setUploadError] = useState<ImageErrorKey | null>(null);
  const uploadRef = useRef<HTMLFormElement>(null);
  const { toast } = useSellerToast();
  const room = MAX_PRODUCT_IMAGES - product.images.length;
  // A removed photo is hidden at once and really deleted after a short wait, so "Undo" in the toast is a true undo.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const pendingRemovals = useRef(
    new Map<string, { run: () => void; timer: ReturnType<typeof setTimeout> }>(),
  );
  const busy =
    hidden.size > 0 ||
    add.isPending ||
    remove.isPending ||
    reorder.isPending ||
    queue.some((q) => q.status === "uploading");
  const ids = product.images.map((m) => m.id);

  const upload = async (e: FormEvent) => {
    e.preventDefault();
    setUploadError(null);
    if (files.length === 0) {
      setUploadError("fileMissing");
      requestAnimationFrame(() => focusFirstInvalid(uploadRef.current));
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
    let added = 0;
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
        added++;
      } catch (err) {
        patch(i, { status: "failed", error: errorKey(err) });
        if (batch.length === 1) setUploadError(errorKey(err)); // a single file: the message sits by the button
      }
    }
    if (added > 0) toast({ message: t("images.added", { count: added }), tone: "success" });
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

  const unhide = (id: string) =>
    setHidden((h) => {
      const n = new Set(h);
      n.delete(id);
      return n;
    });
  const removePhoto = (m: ProductDetail["images"][number]) => {
    setError(null);
    const commit = () => {
      const entry = pendingRemovals.current.get(m.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingRemovals.current.delete(m.id);
      remove
        .mutateAsync({ mediaId: m.id, path: m.path, idempotencyKey: `${formId}-rm-${m.id}` })
        .catch((err) => setError(errorKey(err)))
        .finally(() => unhide(m.id));
    };
    pendingRemovals.current.set(m.id, { run: commit, timer: setTimeout(commit, photoUndo.ms) });
    setHidden((h) => new Set(h).add(m.id));
    toast({
      message: t("images.removed"),
      tone: "success",
      duration: photoUndo.ms,
      action: {
        label: t("images.undo"),
        onClick: () => {
          const entry = pendingRemovals.current.get(m.id);
          if (!entry) return;
          clearTimeout(entry.timer);
          pendingRemovals.current.delete(m.id);
          unhide(m.id);
        },
      },
    });
    return Promise.resolve();
  };
  // Leaving the page keeps the seller's decision: a photo still waiting is removed then.
  useEffect(() => {
    const pending = pendingRemovals.current;
    return () => {
      for (const entry of [...pending.values()]) entry.run();
    };
  }, []);

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("images.title")}</h2>
      {product.images.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("images.empty")}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {product.images.map((m, i) =>
            hidden.has(m.id) ? null : (
              <li key={m.id} className="space-y-2">
                <div className="relative">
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
                    <p className="absolute top-2 left-2 rounded-md bg-background/90 px-2 py-0.5 text-xs font-medium text-foreground">
                      {t("images.main")}
                    </p>
                  ) : null}
                </div>
                {replacing === m.id ? (
                  <p className="text-xs text-muted-foreground" role="status">
                    {t("images.replacing")}
                  </p>
                ) : null}
                {product.can_edit ? (
                  <div className="space-y-2">
                    {/* The order moves along the grid, so the arrows point left and right. */}
                    <div className="flex gap-1">
                      <Button
                        variant="outline"
                        className="flex-1"
                        disabled={busy || i === 0}
                        aria-label={`${t("images.moveUp")} ${i + 1}`}
                        onClick={() => move(i, i - 1)}
                      >
                        <ChevronLeft aria-hidden="true" className="size-5" />
                      </Button>
                      <Button
                        variant="outline"
                        className="flex-1"
                        disabled={busy || i === ids.length - 1}
                        aria-label={`${t("images.moveDown")} ${i + 1}`}
                        onClick={() => move(i, i + 1)}
                      >
                        <ChevronRight aria-hidden="true" className="size-5" />
                      </Button>
                    </div>
                    {/* The main photo keeps the slot of "Make main", so every tile's buttons line up. */}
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
                    ) : (
                      <div aria-hidden="true" className="h-[max(2.75rem,var(--target-min,0px))]" />
                    )}
                    <FileInput
                      buttonLabel={t("images.replaceShort")}
                      fileName=""
                      accept="image/*"
                      disabled={busy}
                      aria-label={`${t("images.replace")} ${i + 1}`}
                      className="[&>button]:w-full"
                      onChange={(e) => {
                        void replace(i, e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                    <ConfirmDialog
                      trigger={
                        <Button
                          variant="outline"
                          className="w-full"
                          disabled={busy}
                          aria-label={`${t("images.remove")} ${i + 1}`}
                        >
                          {t("images.remove")}
                        </Button>
                      }
                      title={t("images.removeTitle", { n: i + 1 })}
                      description={t("images.removeHint")}
                      confirmLabel={t("images.removeYes")}
                      pendingLabel={t("images.removing")}
                      cancelLabel={t("images.keep")}
                      tone="destructive"
                      onConfirm={() => removePhoto(m)}
                      error={error ? t(`images.errors.${error}` as never) : null}
                    />
                  </div>
                ) : null}
              </li>
            ),
          )}
        </ul>
      )}
      <FormMessage tone="error">{error ? t(`images.errors.${error}` as never) : null}</FormMessage>
      {product.can_edit && room > 0 ? (
        <form
          ref={uploadRef}
          onSubmit={(e) => void upload(e)}
          noValidate
          className="space-y-3 rounded-lg border border-dashed border-border bg-muted/20 p-4"
        >
          <Field
            label={t("images.file")}
            hint={t("images.hint", { room })}
            required
            error={uploadError === "fileMissing" ? t("images.errors.fileMissing") : undefined}
          >
            {(control) => (
              <FileInput
                {...control}
                size="lg"
                buttonLabel={t("images.chooseFiles")}
                noFileLabel={t("images.noFile")}
                fileName={files.map((f) => f.name).join(", ")}
                accept="image/*"
                multiple
                onFilesChange={(picked) => {
                  setFiles(picked);
                  setUploadError(null);
                }}
              />
            )}
          </Field>
          <Field label={t("images.alt")} optionalLabel={t("images.optional")}>
            {(control) => (
              <Input
                size="lg"
                maxLength={200}
                {...control}
                value={alt}
                onChange={(e) => setAlt(e.target.value)}
              />
            )}
          </Field>
          <FormMessage tone="error">
            {uploadError && uploadError !== "fileMissing"
              ? t(`images.errors.${uploadError}` as never)
              : null}
          </FormMessage>
          <Button
            type="submit"
            size="lg"
            variant={files.length > 0 ? "default" : "outline"}
            disabled={busy}
          >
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
