import { createFileRoute } from "@tanstack/react-router";
import { parseOrdersSearch } from "../../features/orders/filters";
import { OrdersPage } from "../../features/orders/orders-view";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/orders/")({
  validateSearch: parseOrdersSearch,
  component: OrdersIndex,
});

function OrdersIndex() {
  useRememberListSearch("/orders");
  return <OrdersPage search={Route.useSearch()} />;
}
