import { buttonVariants, cn } from "@korza/ui";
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
      className="mx-auto w-full max-w-5xl space-y-4 p-4 outline-none md:p-6"
    >
      <Link
        to="/more"
        className="inline-flex min-h-12 items-center text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t("back")}
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <Link
          to="/coupons/new"
          className={cn(buttonVariants({ size: "lg" }), "block w-full sm:inline-flex sm:w-auto")}
        >
          {t("new")}
        </Link>
      </div>
      <CouponsPage />
    </main>
  );
}
