import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import { PwaUpdateBanner } from "./features/pwa/pwa-update-banner";
import { SessionProvider } from "./features/auth/session";
import { LocaleProvider } from "./i18n/locale-provider";
import { routeTree } from "./routeTree.gen";
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });
const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const rootElement = document.getElementById("root")!;
if (!rootElement.innerHTML) {
  ReactDOM.createRoot(rootElement).render(
    <StrictMode>
      <LocaleProvider>
        <PwaUpdateBanner />
        <SessionProvider>
          <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
          </QueryClientProvider>
        </SessionProvider>
      </LocaleProvider>
    </StrictMode>,
  );
}
