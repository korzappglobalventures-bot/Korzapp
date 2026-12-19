import { cn } from "../../lib/cn";

/**
 * The Korzapp logo for headers and sign-in pages. The image is decorative (`alt=""`); the brand name
 * stays in the page as screen-reader text, so links and landmarks keep their accessible name.
 * Each app serves `/logo.png` from its own `public/` (master files: packages/ui/assets/brand).
 */
export function BrandMark({
  name,
  src = "/logo.png",
  className,
}: {
  /** The brand name, e.g. "Korza" (from the `common.brand` message). */
  name: string;
  src?: string;
  className?: string;
}) {
  return (
    <span className="inline-flex items-center">
      <img
        src={src}
        alt=""
        width={256}
        height={238}
        decoding="async"
        className={cn("h-9 w-auto", className)}
      />
      <span className="sr-only">{name}</span>
    </span>
  );
}
