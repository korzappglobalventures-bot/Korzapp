import { Plus, buttonVariants, cn } from "@korza/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseProductsSearch } from "../../features/products/filters";
import { ProductsList } from "../../features/products/products-list";

export const Route = createFileRoute("/_authed/products/")({
  validateSearch: parseProductsSearch,
  component: ProductsPage,
});

function ProductsPage() {
  const t = useTranslations("products");
  const search = Route.useSearch();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-5xl space-y-5 p-4 outline-none md:p-6"
    >
      <div className="space-y-1">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline md:min-h-9"
        >
          {t("backHome")}
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold">{t("title")}</h1>
            <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Link to="/products/new" className={cn(buttonVariants({ size: "lg" }), "gap-2")}>
              <Plus aria-hidden="true" className="size-4" />
              {t("addProduct")}
            </Link>
            <Link
              to="/products/import"
              className={buttonVariants({ variant: "outline", size: "lg" })}
            >
              {t("import.link")}
            </Link>
          </div>
        </div>
      </div>
      <ProductsList search={search} />
    </main>
  );
}
