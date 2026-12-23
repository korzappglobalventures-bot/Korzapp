import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { CmsView } from "../../features/cms/cms-view";

export const Route = createFileRoute("/_authed/cms/")({ component: Page });

function Page() {
  const t = useTranslations("adminCms");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <CmsView />
    </AdminPage>
  );
}
