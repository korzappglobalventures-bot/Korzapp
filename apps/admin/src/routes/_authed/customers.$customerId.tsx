import { createFileRoute } from "@tanstack/react-router";
import { CustomerDetailView } from "../../features/customers/customer-detail-view";

export const Route = createFileRoute("/_authed/customers/$customerId")({
  component: CustomerDetailPage,
});

function CustomerDetailPage() {
  const { customerId } = Route.useParams();
  return <CustomerDetailView customerId={customerId} />;
}
