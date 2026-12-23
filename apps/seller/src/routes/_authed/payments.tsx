import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { PaymentsView } from "../../features/finance/payments-view";

export const Route = createFileRoute("/_authed/payments")({ component: PaymentsPage });

function PaymentsPage() {
  const t = useTranslations("finance");
  const c = useTranslations("common");
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-5xl space-y-5 p-4 outline-none md:p-6"
    >
      <Link
        to="/more"
        className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline md:min-h-9"
      >
        {c("navMore")}
      </Link>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <Link
          to="/earnings"
          className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline md:min-h-9"
        >
          {t("earningsLink")}
        </Link>
      </div>
      <PaymentsView />
    </main>
  );
}
