// Real route table: docs/ARCHITECTURE.md section 2.1 (dashboard, customers, sellers, catalog, ...).
// Built out starting at M1 (docs/PHASES.md). This root route just proves routing works.
import { createRootRoute, Outlet } from "@tanstack/react-router";

export const Route = createRootRoute({
  component: () => <Outlet />,
});
