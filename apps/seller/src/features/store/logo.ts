// Logo handling: shrink on the device (WebP, longest side 1280 px, docs/DESIGN.md 3.8) before upload, so a 5 MB camera
// photo never goes over a weak connection. The bucket accepts only image/webp up to 512 KB (migration 0043).
export const LOGO_MAX_SIDE = 1280;
export const LOGO_MAX_BYTES = 524_288;
const QUALITIES = [0.7, 0.55, 0.4] as const;

/** Output size: the longest side capped at `max`, aspect ratio kept, never upscaled, at least 1 px. */
export function planLogoSize(width: number, height: number, max = LOGO_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/");
}

/** The only path shape the server accepts for this seller's logo. */
export function logoStoragePath(sellerId: string, uuid: string): string {
  return `sellers/${sellerId}/logo/${uuid}.webp`;
}

export class LogoError extends Error {}

/** Draws the photo smaller on a canvas and encodes WebP, lowering quality until it fits the bucket limit. */
export async function compressLogo(file: File): Promise<Blob> {
  if (!isImageFile(file)) throw new LogoError("type");
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = planLogoSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new LogoError("canvas");
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    for (const quality of QUALITIES) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", quality),
      );
      if (blob && blob.type === "image/webp" && blob.size <= LOGO_MAX_BYTES) return blob;
    }
    throw new LogoError("too_large");
  } catch (error) {
    throw error instanceof LogoError ? error : new LogoError("decode");
  }
}
