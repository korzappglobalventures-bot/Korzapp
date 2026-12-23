import { createFileRoute } from "@tanstack/react-router";
import { DeliveryExceptionsPage } from "../../features/delivery-exceptions/delivery-exceptions-view";
import { parseDeliveryExceptionsSearch } from "../../features/delivery-exceptions/filters";
import { useRememberListSearch } from "../../features/shell/list-return";

export const Route = createFileRoute("/_authed/delivery-exceptions/")({
  validateSearch: parseDeliveryExceptionsSearch,
  component: DeliveryExceptionsIndex,
});

function DeliveryExceptionsIndex() {
  useRememberListSearch("/delivery-exceptions");
  return <DeliveryExceptionsPage search={Route.useSearch()} />;
}
