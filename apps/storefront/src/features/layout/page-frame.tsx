import { cn, PageHeader } from "@korza/ui";
import type { ReactNode } from "react";

/**
 * The one page frame of the storefront's own pages (wave 1 T6): one width per kind of page, the same top padding,
 * one h1 style and one title-to-intro gap (the shared PageHeader). "reading" is for text and forms (help, grievance,
 * policies, invoices), "wide" for grids and two-column pages (cart, checkout, order detail).
 */
export function PageFrame({
  width = "reading",
  title,
  back,
  description,
  meta,
  actions,
  className,
  children,
}: {
  width?: "reading" | "wide";
  title: ReactNode;
  back?: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn(frameClassName(width), className)}>
      <PageHeader
        title={title}
        back={back}
        description={description}
        meta={meta}
        actions={actions}
        className="mb-0"
      />
      {children}
    </div>
  );
}

/** The frame's box alone, for a page that renders its own header inside a Suspense boundary. */
export function frameClassName(width: "reading" | "wide" = "reading"): string {
  return cn(
    "mx-auto flex w-full flex-col gap-6 px-4 pt-6 pb-8 sm:pt-8",
    width === "reading" ? "max-w-3xl" : "max-w-6xl",
  );
}
