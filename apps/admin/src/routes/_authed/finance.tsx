import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { FinanceView } from "../../features/finance/finance-view";
import { AdminPage } from "../../features/shell/admin-page";

export const Route = createFileRoute("/_authed/finance")({ component: FinancePage });

function FinancePage() {
  const t = useTranslations("adminFinance");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <FinanceView />
    </AdminPage>
  );
}
