import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseOrdersSearch } from "../../features/orders/filters";
import { OrdersList } from "../../features/orders/orders-list";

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
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <Link
        to="/"
        className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
      >
        {t("seller.backHome")}
      </Link>
      <h1 className="text-xl font-semibold">{t("seller.title")}</h1>
      <OrdersList search={search} />
    </main>
  );
}
