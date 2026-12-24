import { createFileRoute } from "@tanstack/react-router";
import { useRememberListSearch } from "../../features/shell/list-return";
import { parseSupportSearch } from "../../features/support/filters";
import { SupportPage } from "../../features/support/support-view";

export const Route = createFileRoute("/_authed/support/")({
  validateSearch: parseSupportSearch,
  component: Page,
});

function Page() {
  useRememberListSearch("/support");
  return <SupportPage search={Route.useSearch()} />;
}
