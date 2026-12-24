import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CouponForm } from "../../features/coupons/coupon-form";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/coupons/new")({ component: Page });

function Page() {
  const t = useTranslations("sellerCoupons");
  return (
    <SellerPage wide title={t("newTitle")} back={{ to: "/coupons", label: t("allCoupons") }}>
      <CouponForm />
    </SellerPage>
  );
}
