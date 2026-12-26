import { createFileRoute } from "@tanstack/react-router";
import { FieldVisitsSellerView } from "../../features/field-visits/field-visits-view";

export const Route = createFileRoute("/_authed/field-visits/$sellerId")({
  component: FieldVisitsSellerPage,
});

function FieldVisitsSellerPage() {
  const { sellerId } = Route.useParams();
  return <FieldVisitsSellerView sellerId={sellerId} />;
}
