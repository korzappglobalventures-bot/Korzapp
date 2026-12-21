import { Skeleton } from "../ui/skeleton";
import { ProductGrid, ProductGridItem } from "./product-grid";

export function ProductCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <Skeleton className="aspect-square w-full rounded-none" />
      <div className="flex flex-col gap-2 p-3">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-5 w-1/3" />
      </div>
    </div>
  );
}

export function ProductGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <ProductGrid>
      {Array.from({ length: count }, (_, i) => (
        <ProductGridItem key={i}>
          <ProductCardSkeleton />
        </ProductGridItem>
      ))}
    </ProductGrid>
  );
}
