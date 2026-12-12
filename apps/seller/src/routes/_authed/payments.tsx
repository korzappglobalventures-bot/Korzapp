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
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <Link
        to="/more"
        className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
      >
        {c("navMore")}
      </Link>
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <PaymentsView />
    </main>
  );
}
