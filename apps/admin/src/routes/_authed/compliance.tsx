import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { ComplianceView } from "../../features/compliance/compliance-view";

export const Route = createFileRoute("/_authed/compliance")({
  component: CompliancePage,
});

function CompliancePage() {
  const t = useTranslations("adminCompliance");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <ComplianceView />
    </AdminPage>
  );
}
