import { getMessages } from "@korza/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { IntlProvider } from "use-intl";
import { SessionProvider } from "../features/auth/session";
import { routeTree } from "../routeTree.gen";

const messages = getMessages("en", [
  "auth",
  "account",
  "common",
  "orders",
  "mfa",
  "onboarding",
  "moderation",
  "adminDashboard",
  "adminFinance",
  "adminDeliveryExceptions",
  "adminReturns",
  "adminSupport",
  "adminReviews",
  "adminCms",
  "adminFees",
  "adminSellers",
  "adminCatalogGovernance",
  "adminCatalogWaves",
  "adminGrievances",
  "adminTrust",
  "adminCompliance",
  "adminCoupons",
  "adminFlags",
  "adminSearchSynonyms",
  "adminBrands",
  "wave3AdminCatalog",
  "adminAdminUsers",
  "adminCustomers",
  "adminAudit",
  "adminReports",
  "adminContent",
  "adminToasts",
  "adminMaker",
  "adminNotifications",
  "adminWave3Ops",
  "adminSubscriptions",
  "adminCancellationFees",
]);

/** Mounts the real route tree and providers at `path`, with an in-memory history. */
export function renderApp(path: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <IntlProvider locale="en" messages={messages}>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </QueryClientProvider>
    </IntlProvider>,
  );
  return { router, ...utils };
}
