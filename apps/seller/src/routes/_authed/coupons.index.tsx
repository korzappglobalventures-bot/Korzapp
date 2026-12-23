import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CouponsPage } from "../../features/coupons/coupons-page";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/coupons/")({ component: Page });

function Page() {
  const t = useTranslations("sellerCoupons");
  return (
    <SellerPage title={t("title")} back={"more"}>
      <CouponsPage />
    </SellerPage>
  );
}
