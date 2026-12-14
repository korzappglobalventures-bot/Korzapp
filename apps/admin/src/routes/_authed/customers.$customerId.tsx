import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CustomerDetailView } from "../../features/customers/customer-detail-view";

export const Route = createFileRoute("/_authed/customers/$customerId")({
  component: CustomerDetailPage,
});

function CustomerDetailPage() {
  const { customerId } = Route.useParams();
  const navigate = useNavigate();
  return (
    <CustomerDetailView
      customerId={customerId}
      onClose={() => void navigate({ to: "/customers" })}
    />
  );
}
