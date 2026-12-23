import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ProductForm } from "../../features/products/product-form";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/products/new")({ component: NewProductPage });

function NewProductPage() {
  const t = useTranslations("products");
  return (
    <SellerPage title={t("newTitle")} back={{ to: "/products", label: t("back") }}>
      <ProductForm />
    </SellerPage>
  );
}
