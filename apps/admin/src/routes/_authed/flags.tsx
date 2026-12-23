import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { FlagsView } from "../../features/flags/flags-view";

export const Route = createFileRoute("/_authed/flags")({
  component: FlagsPage,
});

function FlagsPage() {
  const t = useTranslations("adminFlags");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <FlagsView />
    </AdminPage>
  );
}
