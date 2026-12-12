import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { OrderDetailView } from "../../features/order-detail/order-detail-view";

export const Route = createFileRoute("/_authed/orders/$orderId")({
  component: OrderDetailPage,
});

function OrderDetailPage() {
  const { orderId } = Route.useParams();
  const navigate = useNavigate();
  return <OrderDetailView orderId={orderId} onClose={() => void navigate({ to: "/orders" })} />;
}
