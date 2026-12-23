import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { EarningsView } from "../../features/earnings/earnings-view";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/earnings")({ component: EarningsPage });

function EarningsPage() {
  const t = useTranslations("earnings");
  return (
    <SellerPage title={t("title")} back={"more"}>
      <EarningsView />
    </SellerPage>
  );
}
