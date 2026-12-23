import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { FeesView } from "../../features/fees/fees-view";
import { AdminPage } from "../../features/shell/admin-page";

export const Route = createFileRoute("/_authed/fees")({ component: FeesPage });

function FeesPage() {
  const t = useTranslations("adminFees");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <FeesView />
    </AdminPage>
  );
}
