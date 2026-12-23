import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { ContentView } from "../../features/content/content-view";

export const Route = createFileRoute("/_authed/content")({
  component: ContentPage,
});

function ContentPage() {
  const t = useTranslations("adminContent");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <ContentView />
    </AdminPage>
  );
}
