import { createFileRoute } from "@tanstack/react-router";
import { parseReturnsSearch } from "../../features/returns/filters";
import { ReturnsPage } from "../../features/returns/returns-view";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/returns/")({
  validateSearch: parseReturnsSearch,
  component: ReturnsIndex,
});

function ReturnsIndex() {
  useRememberListSearch("/returns");
  return <ReturnsPage search={Route.useSearch()} />;
}
