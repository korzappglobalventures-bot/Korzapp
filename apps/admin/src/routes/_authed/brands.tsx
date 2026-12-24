import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { BrandsView } from "../../features/brands/brands-view";
import { AdminPage } from "../../features/shell/admin-page";

export const Route = createFileRoute("/_authed/brands")({
  component: BrandsPage,
});

function BrandsPage() {
  const t = useTranslations("adminBrands");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <BrandsView />
    </AdminPage>
  );
}
