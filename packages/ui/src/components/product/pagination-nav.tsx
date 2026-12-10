import { buttonVariants } from "../ui/button";

type Side = { href: string; label: string };

/** Keyset-style Previous/Next only (DESIGN 2.4). A side that is not supplied renders nothing. */
export function PaginationNav({
  label,
  prev,
  next,
  status,
}: {
  label: string;
  prev?: Side;
  next?: Side;
  status?: string;
}) {
  if (!prev && !next) return null;
  return (
    <nav aria-label={label} className="flex items-center justify-between gap-3">
      {prev ? (
        <a href={prev.href} rel="prev" className={buttonVariants({ variant: "outline" })}>
          {prev.label}
        </a>
      ) : (
        <span />
      )}
      {status ? <span className="text-sm text-muted-foreground">{status}</span> : null}
      {next ? (
        <a href={next.href} rel="next" className={buttonVariants({ variant: "outline" })}>
          {next.label}
        </a>
      ) : (
        <span />
      )}
    </nav>
  );
}
