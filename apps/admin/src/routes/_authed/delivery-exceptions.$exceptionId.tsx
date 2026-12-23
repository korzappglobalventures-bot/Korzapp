import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { DeliveryExceptionsPage } from "../../features/delivery-exceptions/delivery-exceptions-view";
import { ExceptionDetailView } from "../../features/delivery-exceptions/exception-detail-view";
import { parseDeliveryExceptionsSearch } from "../../features/delivery-exceptions/filters";
import { listSearchFor } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/delivery-exceptions/$exceptionId")({
  component: ExceptionDetailPage,
});

/** The exception opens in a sheet over the queue it came from (its kind kept), never over a blank page. */
function ExceptionDetailPage() {
  const { exceptionId } = Route.useParams();
  const navigate = useNavigate();
  // The sheet belongs to the exceptions tab, so the page behind it always shows that tab.
  const { kind } = parseDeliveryExceptionsSearch(listSearchFor("/delivery-exceptions") ?? {});
  const listSearch = kind ? { kind } : {};
  return (
    <>
      <DeliveryExceptionsPage search={listSearch} behindSheet />
      <ExceptionDetailView
        exceptionId={exceptionId}
        onClose={() => void navigate({ to: "/delivery-exceptions", search: listSearch })}
      />
    </>
  );
}
