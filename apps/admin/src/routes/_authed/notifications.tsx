import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { NotificationsView } from "../../features/notifications/notifications-view";

export const Route = createFileRoute("/_authed/notifications")({
  component: NotificationsPage,
});

function NotificationsPage() {
  const t = useTranslations("adminNotifications");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <NotificationsView />
    </AdminPage>
  );
}
