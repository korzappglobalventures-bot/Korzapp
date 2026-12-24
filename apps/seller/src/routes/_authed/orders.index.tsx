import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseOrdersSearch } from "../../features/orders/filters";
import { OrdersList } from "../../features/orders/orders-list";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/orders/")({
  validateSearch: parseOrdersSearch,
  component: OrdersPage,
});

// A bottom-nav tab root: no back link (the tab bar is the way home).
function OrdersPage() {
  const t = useTranslations("orders");
  const search = Route.useSearch();
  return (
    <SellerPage title={t("seller.title")} back={null}>
      <OrdersList search={search} />
    </SellerPage>
  );
}
