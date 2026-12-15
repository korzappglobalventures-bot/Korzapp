// Product photos: shrink on the device (WebP, longest side 1600 px) before upload. The bucket accepts only image/webp up to 1 MiB (migration 0060).
// Since migration 0117 a photo is up to three files made here, in the browser: the original plus a 640 px and a 1280 px wide copy, so a phone
// fetches a small file for a card. The file names carry what exists (see productImagePath), so no server read function changes.
import { planLogoSize } from "../store/logo";

export const PRODUCT_IMAGE_MAX_SIDE = 1600;
export const PRODUCT_IMAGE_MAX_BYTES = 1_048_576;
export const MAX_PRODUCT_IMAGES = 8;
/** Technical values, not business rules: the card shows a photo at about 170 to 400 CSS px, the gallery at 360 to 800. A variant is made only when it is narrower than the original. */
export const PRODUCT_VARIANT_WIDTHS = [640, 1280] as const;
/** Cache lifetime of a product photo in seconds (one year). Safe because every upload has a new unique name and is never overwritten. */
export const PRODUCT_IMAGE_CACHE_SECONDS = "31536000";
const QUALITIES = [0.8, 0.65, 0.5, 0.35] as const;

export class ImageError extends Error {}

export interface ProductImageVariant {
  width: number;
  blob: Blob;
}
export interface ProductImageSet {
  /** The 1600 px (or smaller) original, always present. */
  original: Blob;
  /** The original's real width in pixels. */
  width: number;
  /** Only the variants that were made and fit the bucket limit. */
  variants: ProductImageVariant[];
}

/** Which variant widths to make for an original this wide: only those strictly narrower than it. */
export function planVariantWidths(originalWidth: number): number[] {
  return PRODUCT_VARIANT_WIDTHS.filter((w) => w < originalWidth);
}

/**
 * The only path shapes the server accepts for this seller's product photo (migration 0117):
 *   {uuid}.webp                          no variants
 *   {uuid}_640-1280-1450.webp            variant widths, then the original's own width
 */
export function productImagePath(
  sellerId: string,
  uuid: string,
  variantWidths: readonly number[] = [],
  originalWidth?: number,
): string {
  const base = `sellers/${sellerId}/products/${uuid}`;
  if (variantWidths.length === 0 || originalWidth === undefined) return `${base}.webp`;
  return `${base}_${[...variantWidths, originalWidth].join("-")}.webp`;
}

/** The name of one variant file of the photo made with this uuid. */
export function productVariantPath(sellerId: string, uuid: string, width: number): string {
  return `sellers/${sellerId}/products/${uuid}-${width}.webp`;
}

const FLAGGED = /^(.*\/products\/[0-9a-f-]{36})_([0-9]{3,4}(?:-[0-9]{3,4}){1,2})\.webp$/;

/** The variant files that belong to an original's path (with or without the bucket prefix); empty for an old photo. */
export function variantPathsOf(originalPath: string): string[] {
  const m = FLAGGED.exec(originalPath.replace(/^product-media\//, ""));
  if (!m) return [];
  return m[2]!
    .split("-")
    .slice(0, -1)
    .map((w) => `${m[1]}-${w}.webp`);
}

type Source = { bitmap: ImageBitmap };

/** Draws the picture at the given size on a canvas and encodes WebP, lowering quality until it fits the bucket limit. */
async function encode({ bitmap }: Source, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ImageError("canvas");
  ctx.drawImage(bitmap, 0, 0, width, height);
  for (const quality of QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", quality),
    );
    if (blob && blob.type === "image/webp" && blob.size <= PRODUCT_IMAGE_MAX_BYTES) return blob;
  }
  throw new ImageError("too_large");
}

/** Draws the photo smaller on a canvas and encodes WebP, lowering quality until it fits the bucket limit. */
export async function compressProductImage(file: File): Promise<Blob> {
  return (await compressProductImageSet(file, { variants: false })).original;
}

/** The original plus the variants. A variant that fails to encode is left out: only the original can fail the upload. */
export async function compressProductImageSet(
  file: File,
  options: { variants?: boolean } = {},
): Promise<ProductImageSet> {
  if (!file.type.startsWith("image/")) throw new ImageError("type");
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const { width, height } = planLogoSize(bitmap.width, bitmap.height, PRODUCT_IMAGE_MAX_SIDE);
      const original = await encode({ bitmap }, width, height);
      const variants: ProductImageVariant[] = [];
      if (options.variants !== false) {
        for (const w of planVariantWidths(width)) {
          try {
            const blob = await encode({ bitmap }, w, Math.max(1, Math.round((height * w) / width)));
            variants.push({ width: w, blob });
          } catch {
            // a missing variant only means a bigger download; never an error for the seller
          }
        }
      }
      return { original, width, variants };
    } finally {
      bitmap.close();
    }
  } catch (error) {
    throw error instanceof ImageError ? error : new ImageError("decode");
  }
}
