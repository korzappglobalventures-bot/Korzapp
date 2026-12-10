import { getMessages } from "@korza/i18n";
import { render } from "@testing-library/react";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { IntlProvider } from "use-intl";
import { SessionProvider } from "../features/auth/session";
import { routeTree } from "../routeTree.gen";

const messages = getMessages("en", ["auth", "account", "common", "orders", "mfa"]);

/** Mounts the real route tree and providers at `path`, with an in-memory history. */
export function renderApp(path: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const utils = render(
    <IntlProvider locale="en" messages={messages}>
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </IntlProvider>,
  );
  return { router, ...utils };
}
