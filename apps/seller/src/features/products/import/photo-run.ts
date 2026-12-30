import { addProductImage } from "../api";
import { mapProductError, type ProductErrorKey } from "../errors";
import { compressProductImageSet, ImageError } from "../product-image";

export type PhotoErrorKey = ProductErrorKey | "imageType" | "imageTooLarge";

/** The photos of one product that was just imported, first photo first. */
export interface PhotoJob {
  ref: string;
  productId: string;
  /** Used as the text that describes each photo (alt text). */
  title: string;
  files: File[];
}

export interface PhotoResult {
  ref: string;
  name: string;
  status: "added" | "failed" | "skipped";
  error?: PhotoErrorKey;
}

export interface PhotoSummary {
  results: PhotoResult[];
  added: number;
  failed: number;
  /** Products that got at least one photo. */
  productsWithPhoto: number;
  cancelled: boolean;
}

const errorKey = (err: unknown): PhotoErrorKey =>
  err instanceof ImageError
    ? err.message === "type"
      ? "imageType"
      : "imageTooLarge"
    : mapProductError(err);

/**
 * Adds the matched photos to the products the import just created, through the SAME function the photo screen uses (shrink in the browser, a
 * 640 and a 1280 wide copy, upload, record), so every rule applies as usual. Products go three at a time; the photos of one product go one after
 * the other, so the first file is the main photo. A failing photo is reported and the next one still goes. The product stays a draft either way.
 */
export async function runPhotos(args: {
  jobs: PhotoJob[];
  sellerId: string;
  importId: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  concurrency?: number;
}): Promise<PhotoSummary> {
  const total = args.jobs.reduce((n, j) => n + j.files.length, 0);
  const results: PhotoResult[] = [];
  let done = 0;
  let next = 0;
  const tick = () => args.onProgress?.(++done, total);

  const worker = async () => {
    while (next < args.jobs.length) {
      const job = args.jobs[next++]!;
      for (let i = 0; i < job.files.length; i++) {
        const file = job.files[i]!;
        if (args.signal?.aborted) {
          results.push({ ref: job.ref, name: file.name, status: "skipped" });
          tick();
          continue;
        }
        try {
          const set = await compressProductImageSet(file);
          await addProductImage({
            productId: job.productId,
            sellerId: args.sellerId,
            blob: set.original,
            width: set.width,
            variants: set.variants,
            alt: job.title.slice(0, 200) || null,
            idempotencyKey: `${args.importId}-ph-${job.ref}-${i}-${file.name}-${file.size}`,
          });
          results.push({ ref: job.ref, name: file.name, status: "added" });
        } catch (e) {
          results.push({ ref: job.ref, name: file.name, status: "failed", error: errorKey(e) });
        }
        tick();
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(args.concurrency ?? 3, args.jobs.length)) }, worker),
  );
  const added = results.filter((r) => r.status === "added");
  return {
    results,
    added: added.length,
    failed: results.filter((r) => r.status === "failed").length,
    productsWithPhoto: new Set(added.map((r) => r.ref)).size,
    cancelled: results.some((r) => r.status === "skipped"),
  };
}
