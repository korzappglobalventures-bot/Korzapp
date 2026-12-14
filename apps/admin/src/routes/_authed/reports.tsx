import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReportsView } from "../../features/reports/reports-view";

export const Route = createFileRoute("/_authed/reports")({
  component: ReportsPage,
});

function ReportsPage() {
  const t = useTranslations("adminReports");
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
      <ReportsView />
    </main>
  );
}
