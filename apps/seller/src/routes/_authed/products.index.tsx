import { createFileRoute } from "@tanstack/react-router";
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
    <SellerPage title={t("title")} back={null}>
      <ProductsList search={search} />
    </SellerPage>
  );
}
