import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { QueueView } from "../../features/moderation/queue-view";
import { AdminPage } from "../../features/shell/admin-page";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/moderation/")({ component: ModerationPage });

function ModerationPage() {
  const t = useTranslations("moderation");
  useRememberListSearch("/moderation");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <QueueView />
    </AdminPage>
  );
}
