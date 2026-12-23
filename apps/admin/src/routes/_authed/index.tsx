import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { DashboardView } from "../../features/dashboard/dashboard-view";
import { AdminPage } from "../../features/shell/admin-page";

export const Route = createFileRoute("/_authed/")({
  component: DashboardPage,
});

function DashboardPage() {
  const t = useTranslations("adminDashboard");
  return (
    <AdminPage title={t("title")}>
      <DashboardView />
    </AdminPage>
  );
}
