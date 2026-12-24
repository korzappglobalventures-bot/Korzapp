import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CouponDetail } from "../../features/coupons/coupon-detail";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/coupons/$couponId")({ component: Page });

function Page() {
  const t = useTranslations("sellerCoupons");
  const { couponId } = Route.useParams();
  return (
    <SellerPage wide title={t("detailTitle")} back={{ to: "/coupons", label: t("allCoupons") }}>
      <CouponDetail id={couponId} />
    </SellerPage>
  );
}
