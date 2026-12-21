import { Skeleton } from "@korza/ui";

// Same shape as the page (photo, title, price, buy card) so nothing jumps when it arrives.
export default function ProductLoading() {
  return (
    <div
      className="mx-auto grid w-full max-w-6xl gap-6 px-4 pb-8 pt-5 sm:pt-8 md:grid-cols-2 md:gap-10"
      aria-busy="true"
    >
      <Skeleton className="aspect-square w-full rounded-2xl" />
      <div className="flex flex-col gap-4">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-9 w-1/4" />
        <Skeleton className="h-40 w-full rounded-2xl" />
        <Skeleton className="h-28 w-full rounded-2xl" />
      </div>
    </div>
  );
}
