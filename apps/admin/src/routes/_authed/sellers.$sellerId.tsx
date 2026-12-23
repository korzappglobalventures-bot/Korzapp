import { createFileRoute } from "@tanstack/react-router";
import { SellerDetailView } from "../../features/sellers/seller-detail-view";

export const Route = createFileRoute("/_authed/sellers/$sellerId")({
  component: SellerDetailPage,
});

/** The detail draws its own page frame: its h1 is the seller's name once loaded. */
function SellerDetailPage() {
  const { sellerId } = Route.useParams();
  return <SellerDetailView sellerId={sellerId} />;
}
