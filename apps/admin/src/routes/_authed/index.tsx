import { createFileRoute } from "@tanstack/react-router";
import { AccountView } from "../../features/auth/account-view";

export const Route = createFileRoute("/_authed/")({
  component: AccountView,
});
