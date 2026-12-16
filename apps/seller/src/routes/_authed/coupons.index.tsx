import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CouponsPage } from "../../features/coupons/coupons-page";

export const Route = createFileRoute("/_authed/coupons/")({ component: Page });

function Page() {
  const t = useTranslations("sellerCoupons");

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <Link
        to="/more"
        className="inline-flex min-h-12 items-center text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t("back")}
      </Link>
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <CouponsPage />
    </main>
  );
}
