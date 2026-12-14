import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReturnsView } from "../../features/returns/returns-view";
import { parseReturnsSearch } from "../../features/returns/filters";

export const Route = createFileRoute("/_authed/returns/")({
  validateSearch: parseReturnsSearch,
  component: ReturnsPage,
});

function ReturnsPage() {
  const t = useTranslations("adminReturns");
  const search = Route.useSearch();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl space-y-4 p-4 outline-none"
    >
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
      </div>
      <ReturnsView search={search} />
    </main>
  );
}
