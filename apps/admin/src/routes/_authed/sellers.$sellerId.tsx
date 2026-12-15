import { createFileRoute } from "@tanstack/react-router";
import { SellerDetailView } from "../../features/sellers/seller-detail-view";

export const Route = createFileRoute("/_authed/sellers/$sellerId")({
  component: SellerDetailPage,
});

function SellerDetailPage() {
  const { sellerId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl space-y-4 p-4 outline-none"
    >
      <SellerDetailView sellerId={sellerId} />
    </main>
  );
}
