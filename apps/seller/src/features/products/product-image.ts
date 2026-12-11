// Product photos: shrink on the device (WebP, longest side 1600 px) before upload. The bucket accepts only image/webp up to 1 MiB (migration 0059).
import { planLogoSize } from "../store/logo";

export const PRODUCT_IMAGE_MAX_SIDE = 1600;
export const PRODUCT_IMAGE_MAX_BYTES = 1_048_576;
export const MAX_PRODUCT_IMAGES = 8;
const QUALITIES = [0.8, 0.65, 0.5, 0.35] as const;

export class ImageError extends Error {}

/** The only path shape the server accepts for this seller's product photo. */
export function productImagePath(sellerId: string, uuid: string): string {
  return `sellers/${sellerId}/products/${uuid}.webp`;
}

/** Draws the photo smaller on a canvas and encodes WebP, lowering quality until it fits the bucket limit. */
export async function compressProductImage(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new ImageError("type");
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = planLogoSize(bitmap.width, bitmap.height, PRODUCT_IMAGE_MAX_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ImageError("canvas");
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    for (const quality of QUALITIES) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", quality),
      );
      if (blob && blob.type === "image/webp" && blob.size <= PRODUCT_IMAGE_MAX_BYTES) return blob;
    }
    throw new ImageError("too_large");
  } catch (error) {
    throw error instanceof ImageError ? error : new ImageError("decode");
  }
}
