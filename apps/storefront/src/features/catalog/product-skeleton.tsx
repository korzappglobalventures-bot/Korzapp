import { Skeleton } from "@korza/ui";

/**
 * Same shape as the page (breadcrumb row, photo, sold by, title, price, buy card, delivery card) so nothing jumps when it
 * arrives: the missing 44 px breadcrumb row and a short right column moved the photo down (CLS 0.1 to 0.14 on a laptop).
 */
export function ProductSkeleton() {
  return (
    <>
      <Skeleton className="h-11 w-2/3 max-w-sm" />
      <div aria-busy="true" className="grid gap-6 md:grid-cols-2 md:gap-10">
        <Skeleton className="aspect-square w-full rounded-2xl" />
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-9 w-3/4" />
          </div>
          <Skeleton className="h-10 w-1/3" />
          <Skeleton className="h-52 w-full rounded-2xl" />
          <Skeleton className="h-56 w-full rounded-2xl" />
          <Skeleton className="h-24 w-full rounded-2xl" />
        </div>
      </div>
    </>
  );
}
