import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { parseGrievancesSearch } from "../../features/grievances/filters";
import { GrievanceDetailView } from "../../features/grievances/grievance-detail-view";
import { GrievancesPage } from "../../features/grievances/grievances-view";
import { listSearchFor } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/grievances/$grievanceId")({
  component: GrievanceDetailPage,
});

/** The grievance opens in a sheet over the queue it came from (its tab and scope kept), never over a blank page. */
function GrievanceDetailPage() {
  const { grievanceId } = Route.useParams();
  const navigate = useNavigate();
  const listSearch = parseGrievancesSearch(listSearchFor("/grievances") ?? {});
  return (
    <>
      <GrievancesPage search={listSearch} behindSheet />
      <GrievanceDetailView
        grievanceId={grievanceId}
        onClose={() => void navigate({ to: "/grievances", search: listSearch })}
      />
    </>
  );
}
