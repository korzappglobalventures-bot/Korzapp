import { createFileRoute } from "@tanstack/react-router";
import { AssistedOnboardingPage } from "../../features/sellers/assisted-onboarding";

// Field-agent-assisted onboarding (class A 15): the seller's own account and store application in one form.
export const Route = createFileRoute("/_authed/sellers/new")({
  component: AssistedOnboardingPage,
});
