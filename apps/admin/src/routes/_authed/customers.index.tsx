import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseCustomersSearch } from "../../features/customers/filters";
import { CustomersView } from "../../features/customers/customers-view";

export const Route = createFileRoute("/_authed/customers/")({
  validateSearch: parseCustomersSearch,
  component: CustomersPage,
});

function CustomersPage() {
  const t = useTranslations("adminCustomers");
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
      <CustomersView search={search} />
    </main>
  );
}
