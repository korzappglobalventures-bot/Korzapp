import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { ReportsView } from "../../features/reports/reports-view";

export const Route = createFileRoute("/_authed/reports")({
  component: ReportsPage,
});

function ReportsPage() {
  const t = useTranslations("adminReports");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <ReportsView />
    </AdminPage>
  );
}
