import { createFileRoute } from "@tanstack/react-router";
import { MakerDetailView } from "../../features/maker-verifications/detail-view";

export const Route = createFileRoute("/_authed/maker-verifications/$id")({
  component: MakerDetailPage,
});

function MakerDetailPage() {
  const { id } = Route.useParams();
  // The view renders the page frame itself, so every state (loading, error, not found) has one main and one h1.
  return <MakerDetailView id={id} />;
}
