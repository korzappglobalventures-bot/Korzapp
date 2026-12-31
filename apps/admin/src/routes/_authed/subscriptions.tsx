import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
import { SubscriptionsView } from "../../features/subscriptions/subscriptions-view";

export const Route = createFileRoute("/_authed/subscriptions")({
  component: SubscriptionsPage,
});

function SubscriptionsPage() {
  const t = useTranslations("adminSubscriptions");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <SubscriptionsView />
    </AdminPage>
  );
}
