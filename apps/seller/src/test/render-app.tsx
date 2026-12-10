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
  const utils = render(
    <LocaleProvider>
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </LocaleProvider>,
  );
  return { router, ...utils };
}
