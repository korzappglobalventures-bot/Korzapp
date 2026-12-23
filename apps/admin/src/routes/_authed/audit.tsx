import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AdminPage } from "../../features/shell/admin-page";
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
    <AdminPage title={t("title")} description={t("intro")}>
      <AuditView search={search} />
    </AdminPage>
  );
}
