import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { parseReturnsSearch } from "../../features/returns/filters";
import { ReturnDetailView } from "../../features/returns/return-detail-view";
import { ReturnsPage } from "../../features/returns/returns-view";
import { listSearchFor } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/returns/$returnId")({
  component: ReturnDetailPage,
});

/** The return opens in a sheet over the queue it came from (its filters kept), never over a blank page. */
function ReturnDetailPage() {
  const { returnId } = Route.useParams();
  const navigate = useNavigate();
  const listSearch = parseReturnsSearch(listSearchFor("/returns") ?? {});
  return (
    <>
      <ReturnsPage search={listSearch} />
      <ReturnDetailView
        returnId={returnId}
        onClose={() => void navigate({ to: "/returns", search: listSearch })}
      />
    </>
  );
}
