import { ProductGridSkeleton, Skeleton } from "@korza/ui";

// Same shape as the page (breadcrumb, title, count, grid) so nothing jumps when it arrives.
export default function CategoryLoading() {
  return (
    <div
      className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-5 sm:gap-6 sm:py-8"
      aria-busy="true"
    >
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-24" />
      </div>
      <ProductGridSkeleton />
    </div>
  );
}
