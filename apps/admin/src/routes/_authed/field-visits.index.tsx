import { createFileRoute } from "@tanstack/react-router";
import { FieldVisitsListView } from "../../features/field-visits/field-visits-view";

export const Route = createFileRoute("/_authed/field-visits/")({
  component: FieldVisitsListView,
});
