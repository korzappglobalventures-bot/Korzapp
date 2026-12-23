import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseCustomersSearch } from "../../features/customers/filters";
import { CustomersView } from "../../features/customers/customers-view";
import { AdminPage } from "../../features/shell/admin-page";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/customers/")({
  validateSearch: parseCustomersSearch,
  component: CustomersPage,
});

function CustomersPage() {
  const t = useTranslations("adminCustomers");
  const search = Route.useSearch();
  useRememberListSearch("/customers");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <CustomersView search={search} />
    </AdminPage>
  );
}
