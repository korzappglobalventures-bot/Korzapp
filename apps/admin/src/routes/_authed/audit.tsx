import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseAuditSearch } from "../../features/audit/filters";
import { AuditView } from "../../features/audit/audit-view";

export const Route = createFileRoute("/_authed/audit")({
  validateSearch: parseAuditSearch,
  component: AuditPage,
});

function AuditPage() {
  const t = useTranslations("adminAudit");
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
      <AuditView search={search} />
    </main>
  );
}
