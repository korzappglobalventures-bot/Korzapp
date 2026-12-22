import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { TrustDetailView } from "../../features/trust/trust-detail-view";

export const Route = createFileRoute("/_authed/trust/$caseId")({
  component: TrustDetailPage,
});

function TrustDetailPage() {
  const { caseId } = Route.useParams();
  const navigate = useNavigate();
  // The page's landmark and the skip link's target (#main-content), as on every other admin route.
  return (
    <main id="main-content" tabIndex={-1} className="outline-none">
      <TrustDetailView caseId={caseId} onClose={() => void navigate({ to: "/trust" })} />
    </main>
  );
}
