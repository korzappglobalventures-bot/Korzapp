import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { RateRequestsPage } from "../../features/products/rate-requests-page";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/settings/commission")({
  component: CommissionRequestsRoute,
});

function CommissionRequestsRoute() {
  const t = useTranslations("sellerCommission");
  return (
    <SellerPage title={t("requests.title")} back={"more"}>
      <RateRequestsPage />
    </SellerPage>
  );
}
