import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { PrefsForm } from "../../features/notify-prefs/prefs-form";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/settings/messages")({ component: MessagesRoute });

function MessagesRoute() {
  const t = useTranslations("notifyPrefs");
  return (
    <SellerPage title={t("title")} back={"more"} description={t("intro")}>
      <PrefsForm />
    </SellerPage>
  );
}
