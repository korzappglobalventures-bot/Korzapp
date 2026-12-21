// Banner image handling: shrink on the device (WebP, longest side 1600 px) before upload, and also make a 640 px and a 1280 px copy
// (only the ones narrower than the original) so a phone does not download the large picture. The bucket `cms-banners` accepts only
// image/webp up to 1 MiB (migrations 0092 and 0218). The file names carry the variant list (same rule as product photos, 0117):
//   original, no variants   banners/{uuid}.webp
//   original with variants  banners/{uuid}_640-1280-1600.webp   (variant widths, then the original's width)
//   a variant file          banners/{uuid}-640.webp
export const BANNER_MAX_SIDE = 1600;
export const BANNER_MAX_BYTES = 1_048_576;
export const BANNER_VARIANT_WIDTHS = [640, 1280] as const;
const QUALITIES = [0.8, 0.65, 0.5, 0.35] as const;

/** Output size: the longest side capped at `max`, aspect ratio kept, never upscaled, at least 1 px. */
export function planBannerSize(width: number, height: number, max = BANNER_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The variant widths worth making: only copies narrower than the original, and only when the original's own width is 3 or 4 digits. */
export function bannerVariantWidths(originalWidth: number): number[] {
  if (originalWidth < 100 || originalWidth > 9999) return [];
  return BANNER_VARIANT_WIDTHS.filter((w) => w < originalWidth);
}

/** The only original path shape the server accepts: `banners/{uuid}.webp`, or with the variant list and the original's width. */
export function bannerStoragePath(
  uuid: string,
  variantWidths: readonly number[] = [],
  originalWidth?: number,
): string {
  if (variantWidths.length === 0 || originalWidth === undefined) return `banners/${uuid}.webp`;
  return `banners/${uuid}_${[...variantWidths, originalWidth].join("-")}.webp`;
}

/** The file name of one variant. */
export function bannerVariantPath(uuid: string, width: number): string {
  return `banners/${uuid}-${width}.webp`;
}

export class BannerImageError extends Error {}

/** What the browser made: the original, its width, and the narrower copies. */
export interface BannerImage {
  original: Blob;
  width: number;
  variants: { width: number; blob: Blob }[];
}

async function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  for (const quality of QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", quality),
    );
    if (blob && blob.type === "image/webp" && blob.size <= BANNER_MAX_BYTES) return blob;
  }
  throw new BannerImageError("too_large");
}

function draw(bitmap: ImageBitmap, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new BannerImageError("canvas");
  ctx.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

export async function compressBanner(file: File): Promise<BannerImage> {
  if (!file.type.startsWith("image/")) throw new BannerImageError("type");
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const { width, height } = planBannerSize(bitmap.width, bitmap.height);
      const original = await encode(draw(bitmap, width, height));
      const variants: BannerImage["variants"] = [];
      for (const w of bannerVariantWidths(width)) {
        const h = Math.max(1, Math.round((height * w) / width));
        variants.push({ width: w, blob: await encode(draw(bitmap, w, h)) });
      }
      return { original, width, variants };
    } finally {
      bitmap.close();
    }
  } catch (error) {
    throw error instanceof BannerImageError ? error : new BannerImageError("decode");
  }
}
