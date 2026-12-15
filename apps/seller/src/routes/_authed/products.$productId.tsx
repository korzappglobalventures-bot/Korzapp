import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ProductDetailView } from "../../features/products/product-detail";

export const Route = createFileRoute("/_authed/products/$productId")({ component: ProductPage });

function ProductPage() {
  const t = useTranslations("products");
  const { productId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <Link
        to="/products"
        className="inline-flex min-h-12 items-center text-primary underline-offset-4 hover:underline"
      >
        {t("back")}
      </Link>
      <h1 className="sr-only">{t("form.title")}</h1>
      <ProductDetailView productId={productId} />
    </main>
  );
}
