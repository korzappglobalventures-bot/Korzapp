import { ProductGridSkeleton } from "@korza/ui";

export default function CategoryLoading() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8" aria-busy="true">
      <ProductGridSkeleton />
    </div>
  );
}
