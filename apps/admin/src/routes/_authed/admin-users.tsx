import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { AdminUsersView } from "../../features/admin-users/admin-users-view";

export const Route = createFileRoute("/_authed/admin-users")({
  component: AdminUsersPage,
});

function AdminUsersPage() {
  const t = useTranslations("adminAdminUsers");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <AdminUsersView />
    </AdminPage>
  );
}
