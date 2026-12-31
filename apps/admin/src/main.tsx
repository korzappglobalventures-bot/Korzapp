import { getMessages } from "@korza/i18n";
import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import { IntlProvider } from "use-intl";
import { SessionProvider } from "./features/auth/session";
import { routeTree } from "./routeTree.gen";
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });
const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// Admin is English only (internal staff); the shared catalogues still carry Hindi if that changes.
const locale = "en";
const messages = getMessages(locale, [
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

const rootElement = document.getElementById("root")!;
if (!rootElement.innerHTML) {
  ReactDOM.createRoot(rootElement).render(
    <StrictMode>
      <IntlProvider locale={locale} messages={messages}>
        <SessionProvider>
          <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
          </QueryClientProvider>
        </SessionProvider>
      </IntlProvider>
    </StrictMode>,
  );
}
