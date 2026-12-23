import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { OrderDetailView } from "../../features/order-detail/order-detail-view";
import { parseOrdersSearch } from "../../features/orders/filters";
import { OrdersPage } from "../../features/orders/orders-view";
import { listSearchFor } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/orders/$orderId")({
  component: OrderDetailPage,
});

/** The order opens in a sheet over the list it came from (its filters and page kept), never over a blank page. */
function OrderDetailPage() {
  const { orderId } = Route.useParams();
  const navigate = useNavigate();
  const listSearch = parseOrdersSearch(listSearchFor("/orders") ?? {});
  return (
    <>
      <OrdersPage search={listSearch} />
      <OrderDetailView
        orderId={orderId}
        onClose={() => void navigate({ to: "/orders", search: listSearch })}
      />
    </>
  );
}
