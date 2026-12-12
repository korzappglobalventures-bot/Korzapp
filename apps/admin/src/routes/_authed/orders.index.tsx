import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseOrdersSearch } from "../../features/orders/filters";
import { OrdersView } from "../../features/orders/orders-view";

export const Route = createFileRoute("/_authed/orders/")({
  validateSearch: parseOrdersSearch,
  component: OrdersPage,
});

function OrdersPage() {
  const t = useTranslations("orders");
  const search = Route.useSearch();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl space-y-4 p-4 outline-none"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="text-xl font-semibold">{t("admin.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("admin.readOnly")}</p>
      </div>
      <OrdersView search={search} />
    </main>
  );
}
