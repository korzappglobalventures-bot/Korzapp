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
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <Link
        to="/"
        className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
      >
        {t("backHome")}
      </Link>
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <ProductsList search={search} />
    </main>
  );
}
