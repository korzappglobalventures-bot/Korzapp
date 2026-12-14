// Banner image handling: shrink on the device (WebP, longest side 1600 px) before upload. The bucket `cms-banners` accepts only
// image/webp up to 1 MiB (migration 0092).
export const BANNER_MAX_SIDE = 1600;
export const BANNER_MAX_BYTES = 1_048_576;
const QUALITIES = [0.8, 0.65, 0.5, 0.35] as const;

/** Output size: the longest side capped at `max`, aspect ratio kept, never upscaled, at least 1 px. */
export function planBannerSize(width: number, height: number, max = BANNER_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The only path shape the server accepts. */
export function bannerStoragePath(uuid: string): string {
  return `banners/${uuid}.webp`;
}

export class BannerImageError extends Error {}

export async function compressBanner(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new BannerImageError("type");
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = planBannerSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new BannerImageError("canvas");
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    for (const quality of QUALITIES) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", quality),
      );
      if (blob && blob.type === "image/webp" && blob.size <= BANNER_MAX_BYTES) return blob;
    }
    throw new BannerImageError("too_large");
  } catch (error) {
    throw error instanceof BannerImageError ? error : new BannerImageError("decode");
  }
}
