import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CancellationFeesView } from "../../features/cancellation-fees/cancellation-fees-view";
import { AdminPage } from "../../features/shell/admin-page";

export const Route = createFileRoute("/_authed/cancellation-fees")({
  component: CancellationFeesPage,
});

function CancellationFeesPage() {
  const t = useTranslations("adminCancellationFees");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <CancellationFeesView />
    </AdminPage>
  );
}
