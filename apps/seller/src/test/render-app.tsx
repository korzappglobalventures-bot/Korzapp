import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { SessionProvider } from "../features/auth/session";
import { LocaleProvider } from "../i18n/locale-provider";
import { routeTree } from "../routeTree.gen";

/** Mounts the real route tree and providers at `path`, with an in-memory history. */
export function renderApp(path: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  // A fresh client per render, and no retries, so a failing call shows its error state at once.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <LocaleProvider>
      <SessionProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </SessionProvider>
    </LocaleProvider>,
  );
  return { router, ...utils };
}
