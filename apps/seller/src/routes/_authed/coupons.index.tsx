import { buttonVariants, cn } from "@korza/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CouponsPage } from "../../features/coupons/coupons-page";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/coupons/")({ component: Page });

function Page() {
  const t = useTranslations("sellerCoupons");
  return (
    <SellerPage
      title={t("title")}
      back={"more"}
      wide
      actions={
        <Link
          to="/coupons/new"
          className={cn(buttonVariants({ size: "lg" }), "w-full sm:inline-flex sm:w-auto")}
        >
          {t("new")}
        </Link>
      }
    >
      <CouponsPage />
    </SellerPage>
  );
}
