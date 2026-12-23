import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ApplicationPage } from "../../features/onboarding/application-page";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/onboarding/status")({ component: StatusRoute });

function StatusRoute() {
  const t = useTranslations("onboarding");
  return (
    <SellerPage title={t("title")} back={"more"}>
      <ApplicationPage />
    </SellerPage>
  );
}
