import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { TrustDetailView } from "../../features/trust/trust-detail-view";

export const Route = createFileRoute("/_authed/trust/$caseId")({
  component: TrustDetailPage,
});

function TrustDetailPage() {
  const { caseId } = Route.useParams();
  const navigate = useNavigate();
  return <TrustDetailView caseId={caseId} onClose={() => void navigate({ to: "/trust" })} />;
}
