import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { CouponsView } from "../../features/coupons/coupons-view";

export const Route = createFileRoute("/_authed/coupons")({
  component: CouponsPage,
});

function CouponsPage() {
  const t = useTranslations("adminCoupons");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <CouponsView />
    </AdminPage>
  );
}
