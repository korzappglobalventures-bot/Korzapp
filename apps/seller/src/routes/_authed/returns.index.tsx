import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReturnsListView } from "../../features/returns/returns-view";

export const Route = createFileRoute("/_authed/returns/")({ component: Page });

function Page() {
  const t = useTranslations("sellerReturns");
  const c = useTranslations("common");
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
        {c("navMore")}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ReturnsListView />
    </main>
  );
}
