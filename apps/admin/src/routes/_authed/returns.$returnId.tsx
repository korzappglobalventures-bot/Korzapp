import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ReturnDetailView } from "../../features/returns/return-detail-view";

export const Route = createFileRoute("/_authed/returns/$returnId")({
  component: ReturnDetailPage,
});

function ReturnDetailPage() {
  const { returnId } = Route.useParams();
  const navigate = useNavigate();
  return <ReturnDetailView returnId={returnId} onClose={() => void navigate({ to: "/returns" })} />;
}
