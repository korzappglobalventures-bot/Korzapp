import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { NotificationsView } from "../../features/notifications/notifications-view";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/notifications")({ component: NotificationsPage });

function NotificationsPage() {
  const t = useTranslations("notifications");
  return (
    <SellerPage title={t("title")} back={"more"}>
      <NotificationsView />
    </SellerPage>
  );
}
