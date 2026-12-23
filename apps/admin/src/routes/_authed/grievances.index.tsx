import { createFileRoute } from "@tanstack/react-router";
import { parseGrievancesSearch } from "../../features/grievances/filters";
import { GrievancesPage } from "../../features/grievances/grievances-view";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/grievances/")({
  validateSearch: parseGrievancesSearch,
  component: GrievancesIndex,
});

function GrievancesIndex() {
  useRememberListSearch("/grievances");
  return <GrievancesPage search={Route.useSearch()} />;
}
