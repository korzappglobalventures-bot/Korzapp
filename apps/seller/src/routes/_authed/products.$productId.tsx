import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ProductDetailView } from "../../features/products/product-detail";
import { SellerBackLink } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/products/$productId")({ component: ProductPage });

function ProductPage() {
  const t = useTranslations("products");
  const { productId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl space-y-4 p-4 md:p-6 outline-none"
    >
      <div data-print="hide">
        <SellerBackLink back={{ to: "/products", label: t("back") }} />
      </div>
      <ProductDetailView productId={productId} />
    </main>
  );
}
