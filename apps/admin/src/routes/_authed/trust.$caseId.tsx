import { createFileRoute } from "@tanstack/react-router";
import { TrustDetailView } from "../../features/trust/trust-detail-view";

export const Route = createFileRoute("/_authed/trust/$caseId")({
  component: TrustDetailPage,
});

function TrustDetailPage() {
  const { caseId } = Route.useParams();
  // The view renders the page frame itself, so every state (loading, error, not found) has one main and one h1.
  return <TrustDetailView caseId={caseId} />;
}
