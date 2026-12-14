import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { GrievanceDetailView } from "../../features/grievances/grievance-detail-view";

export const Route = createFileRoute("/_authed/grievances/$grievanceId")({
  component: GrievanceDetailPage,
});

function GrievanceDetailPage() {
  const { grievanceId } = Route.useParams();
  const navigate = useNavigate();
  return (
    <GrievanceDetailView
      grievanceId={grievanceId}
      onClose={() => void navigate({ to: "/grievances" })}
    />
  );
}
