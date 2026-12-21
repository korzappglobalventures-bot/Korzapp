import { cn } from "../../lib/cn";
import { ImageOff } from "../ui/icons";

/** The product page puts the gallery in the left half from 768 px (about 560 px at most) and full width below. */
export const GALLERY_IMAGE_SIZES = "(min-width: 768px) 560px, 100vw";

/** No-JS gallery: first image large, thumbnails are plain links to the full image. */
export function Gallery({
  images,
  emptyLabel,
  className,
}: {
  /** `srcSet` lists smaller copies of the image when the photo has them; `url` stays the fallback and the target of the thumbnail link. */
  images: ReadonlyArray<{ url: string; alt: string; srcSet?: string }>;
  emptyLabel: string;
  className?: string;
}) {
  const [first, ...rest] = images;
  if (!first) {
    return (
      <div
        className={cn(
          "flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-2xl bg-muted p-4 text-center text-muted-foreground",
          className,
        )}
      >
        <ImageOff aria-hidden="true" className="size-10" />
        {emptyLabel}
      </div>
    );
  }
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div className="aspect-square w-full overflow-hidden rounded-2xl bg-muted">
        <img
          src={first.url}
          {...(first.srcSet ? { srcSet: first.srcSet, sizes: GALLERY_IMAGE_SIZES } : {})}
          alt={first.alt}
          width={800}
          height={800}
          decoding="async"
          fetchPriority="high"
          className="size-full object-cover"
        />
      </div>
      {rest.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {images.map((img) => (
            <li key={img.url}>
              <a
                href={img.url}
                className="block size-16 overflow-hidden rounded-lg border border-border bg-muted hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <img
                  src={img.url}
                  {...(img.srcSet ? { srcSet: img.srcSet, sizes: "64px" } : {})}
                  alt={img.alt}
                  width={64}
                  height={64}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover"
                />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
