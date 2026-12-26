import { ProductSkeleton } from "../../../../../features/catalog/product-skeleton";

// Same shape as the page (breadcrumb, photo, title, price, buy card) so nothing jumps when it arrives.
export default function ProductLoading() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pt-5 pb-8 sm:gap-6 sm:pt-8">
      <ProductSkeleton />
    </div>
  );
}
