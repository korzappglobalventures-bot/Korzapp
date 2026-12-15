import { createFileRoute } from "@tanstack/react-router";
import { CustomerDetailView } from "../../features/customers/customer-detail-view";

export const Route = createFileRoute("/_authed/customers/$customerId")({
  component: CustomerDetailPage,
});

function CustomerDetailPage() {
  const { customerId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl space-y-4 p-4 outline-none"
    >
      <CustomerDetailView customerId={customerId} />
    </main>
  );
}
