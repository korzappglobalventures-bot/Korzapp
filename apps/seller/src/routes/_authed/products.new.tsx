import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ProductForm } from "../../features/products/product-form";

export const Route = createFileRoute("/_authed/products/new")({ component: NewProductPage });

function NewProductPage() {
  const t = useTranslations("products");
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <Link
        to="/products"
        className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
      >
        {t("back")}
      </Link>
      <h1 className="text-xl font-semibold">{t("newTitle")}</h1>
      <ProductForm />
    </main>
  );
}
