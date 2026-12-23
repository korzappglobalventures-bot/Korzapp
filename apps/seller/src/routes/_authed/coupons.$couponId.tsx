import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CouponDetail } from "../../features/coupons/coupon-detail";

export const Route = createFileRoute("/_authed/coupons/$couponId")({ component: Page });

function Page() {
  const t = useTranslations("sellerCoupons");
  const { couponId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-5xl space-y-4 p-4 outline-none md:p-6"
    >
      <Link
        to="/coupons"
        className="inline-flex min-h-12 items-center text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t("back")}
      </Link>
      <h1 className="text-2xl font-semibold">{t("detailTitle")}</h1>
      <CouponDetail id={couponId} />
    </main>
  );
}
