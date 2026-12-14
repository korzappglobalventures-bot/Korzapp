import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SellerDetailView } from "../../features/sellers/seller-detail-view";

export const Route = createFileRoute("/_authed/sellers/$sellerId")({
  component: SellerDetailPage,
});

function SellerDetailPage() {
  const { sellerId } = Route.useParams();
  const navigate = useNavigate();
  return <SellerDetailView sellerId={sellerId} onClose={() => void navigate({ to: "/sellers" })} />;
}
