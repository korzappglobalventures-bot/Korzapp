import { createFileRoute } from "@tanstack/react-router";
import { DashboardView } from "../../features/dashboard/dashboard-view";

export const Route = createFileRoute("/_authed/")({
  component: DashboardPage,
});

function DashboardPage() {
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl p-4 outline-none md:p-6">
      <DashboardView />
    </main>
  );
}
