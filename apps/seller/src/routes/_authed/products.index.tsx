import { Plus, buttonVariants, cn } from "@korza/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseProductsSearch } from "../../features/products/filters";
import { ProductsList } from "../../features/products/products-list";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/products/")({
  validateSearch: parseProductsSearch,
  component: ProductsPage,
});

// A bottom-nav tab root: no back link (the tab bar is the way home).
function ProductsPage() {
  const t = useTranslations("products");
  const search = Route.useSearch();
  return (
    <SellerPage
      title={t("title")}
      back={null}
      wide
      description={t("subtitle")}
      actions={
        // one row on a phone too, so the list starts higher (products-19)
        <div className="flex flex-wrap items-center gap-2">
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
      }
    >
      <ProductsList search={search} />
    </SellerPage>
  );
}
