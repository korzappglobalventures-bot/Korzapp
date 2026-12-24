import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { ConfigView } from "../../features/config/config-view";

export const Route = createFileRoute("/_authed/config")({
  component: ConfigPage,
});

function ConfigPage() {
  const t = useTranslations("adminWave3Ops");
  return (
    <AdminPage title={t("config.title")} description={t("config.intro")}>
      <ConfigView />
    </AdminPage>
  );
}
