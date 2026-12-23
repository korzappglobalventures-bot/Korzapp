import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { EarningsView } from "../../features/earnings/earnings-view";

export const Route = createFileRoute("/_authed/earnings")({ component: EarningsPage });

function EarningsPage() {
  const t = useTranslations("earnings");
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
        {t("back")}
      </Link>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <Link
          to="/payments"
          className="hidden items-center rounded-md border border-border px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground sm:inline-flex"
        >
          {t("paymentsLink")}
        </Link>
      </div>
      <EarningsView />
    </main>
  );
}
