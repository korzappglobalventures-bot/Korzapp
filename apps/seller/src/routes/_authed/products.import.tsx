import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ImportView } from "../../features/products/import/import-view";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/products/import")({ component: ImportPage });

function ImportPage() {
  const t = useTranslations("products");
  return (
    <SellerPage title={t("import.title")} back={{ to: "/products", label: t("back") }}>
      <ImportView />
    </SellerPage>
  );
}
