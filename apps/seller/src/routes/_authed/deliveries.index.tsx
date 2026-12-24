import { createFileRoute } from "@tanstack/react-router";
import { DeliveriesList } from "../../features/deliveries/deliveries-list";
import { OutdoorFrame } from "../../features/deliveries/outdoor-frame";

// Delivery mode (DESIGN 2.3, MISSING.md item 8): its own route, never inside the dashboard.
export const Route = createFileRoute("/_authed/deliveries/")({ component: DeliveriesPage });

function DeliveriesPage() {
  return (
    <OutdoorFrame>
      <DeliveriesList />
    </OutdoorFrame>
  );
}
