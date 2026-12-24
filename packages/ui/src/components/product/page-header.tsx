import { ChevronLeft } from "lucide-react";
import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";
import { Slot } from "radix-ui";
import { cn } from "../../lib/cn";

export interface BackLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  /**
   * Render the app's router link instead of a plain `<a>`: `<BackLink asChild><Link to="/more">Back to More</Link></BackLink>`.
   * The chevron and the classes are merged onto that link.
   */
  asChild?: boolean;
  ref?: Ref<HTMLAnchorElement> | undefined;
}

/**
 * The one back link (wave 1 T6, T8): a chevron plus the destination's name ("All orders", "Back to More"), placed
 * above the h1, at least the app's target size tall. Use it on sub-pages and detail pages, never on a tab root.
 *
 * @example <BackLink href="/orders">All orders</BackLink>
 */
export function BackLink({ asChild = false, className, children, ref, ...props }: BackLinkProps) {
  const Comp = asChild ? Slot.Root : "a";
  return (
    <Comp
      ref={ref}
      className={cn(
        "-ml-1 inline-flex min-h-[max(2.75rem,var(--target-min,0px))] items-center gap-1 rounded-md px-1 text-sm font-medium text-primary underline-offset-4 hover:underline",
        className,
      )}
      {...props}
    >
      <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
      <Slot.Slottable>{children}</Slot.Slottable>
    </Comp>
  );
}

/**
 * The top of every page (wave 1 T6): optional back link above, one h1 (the record's name on a detail page), an
 * optional meta row (status chips), an intro capped at a readable width (about 70 characters), and an actions slot
 * that sits beside the title from 640 px and below it on a phone. Same spacing on every screen.
 *
 * @example <PageHeader back={<BackLink href="/orders">All orders</BackLink>} title={`Order ${o.order_no}`} meta={<StatusChip … />} actions={<Button>Print</Button>} />
 */
export function PageHeader({
  title,
  back,
  description,
  meta,
  actions,
  headingId,
  className,
}: {
  title: ReactNode;
  /** A BackLink (or nothing on a tab root). */
  back?: ReactNode;
  /** One or two sentences under the title. */
  description?: ReactNode;
  /** Small things beside or under the title: status chips, a date. Never inside the h1. */
  meta?: ReactNode;
  /** Page actions (one primary at most). */
  actions?: ReactNode;
  /** id for the h1, e.g. to label a region with it. */
  headingId?: string | undefined;
  className?: string | undefined;
}) {
  return (
    <header className={cn("mb-6 space-y-2", className)}>
      {back ? <div>{back}</div> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <h1
            id={headingId}
            tabIndex={-1}
            className="text-2xl font-semibold break-words outline-none"
          >
            {title}
          </h1>
          {meta ? <div className="flex flex-wrap items-center gap-2">{meta}</div> : null}
          {description ? (
            <p className="max-w-[70ch] text-base text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
    </header>
  );
}
