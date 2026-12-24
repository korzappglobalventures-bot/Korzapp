import type { ReactNode } from "react";
import { buttonVariants } from "../ui/button";

type Side = { href: string; label: string };

type RenderLinkProps = { side: "prev" | "next"; href: string; label: string; className: string };

const defaultRenderLink = ({ side, href, label, className }: RenderLinkProps) => (
  <a href={href} rel={side === "prev" ? "prev" : "next"} className={className}>
    {label}
  </a>
);

/** Keyset-style Previous/Next only (DESIGN 2.4). A side that is not supplied renders an empty
 * placeholder instead (keeps `status` centered); pass `renderLink` to route through a different
 * link component (e.g. TanStack Router's `Link`) instead of a plain `<a href>`. */
export function PaginationNav({
  label,
  prev,
  next,
  status,
  renderLink = defaultRenderLink,
  showStatusWhenEmpty = false,
}: {
  label: string;
  prev?: Side;
  next?: Side;
  status?: string;
  renderLink?: (props: RenderLinkProps) => ReactNode;
  showStatusWhenEmpty?: boolean;
}) {
  if (!prev && !next && !showStatusWhenEmpty) return null;
  const linkClassName = buttonVariants({ variant: "outline" });
  return (
    // Three equal-weight columns (start, centre, end), so the status stays centred when one side is missing.
    <nav
      aria-label={label}
      className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 [&>:first-child]:justify-self-start [&>:last-child]:justify-self-end"
    >
      {prev ? (
        renderLink({ side: "prev", href: prev.href, label: prev.label, className: linkClassName })
      ) : (
        <span />
      )}
      <span className="text-center text-sm text-muted-foreground">{status ?? null}</span>
      {next ? (
        renderLink({ side: "next", href: next.href, label: next.label, className: linkClassName })
      ) : (
        <span />
      )}
    </nav>
  );
}
