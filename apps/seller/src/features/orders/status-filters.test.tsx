import { render, screen } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { IntlProvider } from "use-intl";
import { describe, expect, it, vi } from "vitest";
import en from "@korza/i18n/locales/en/orders.json";
import { StatusFilters } from "./status-filters";

// QA issue 02: clicking a status chip jumped the sideways row back to the start, because the row looked for
// [aria-current="page"] and the router also marks the "All" link current for every status.
async function setup(active: "in_production" | undefined, path: string) {
  const root = createRootRoute();
  const orders = createRoute({
    getParentRoute: () => root,
    path: "/orders",
    validateSearch: (s: Record<string, unknown>) => s,
    component: () => <StatusFilters active={active} />,
  });
  const router = createRouter({
    routeTree: root.addChildren([orders]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <IntlProvider locale="en" messages={{ orders: en, common: {} } as never}>
      <RouterProvider router={router} />
    </IntlProvider>,
  );
  await screen.findByRole("navigation");
  return router;
}

describe("StatusFilters", () => {
  it("marks exactly one chip as the selected one, even though the router calls All current too", async () => {
    await setup("in_production", "/orders?status=in_production");
    const selected = document.querySelectorAll('[data-selected="true"]');
    expect(selected).toHaveLength(1);
    expect(document.querySelectorAll('a[aria-current="page"]')).toHaveLength(1);
  });

  it("does not scroll the row when the selected chip is already fully visible", async () => {
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo as never;
    const rect = (l: number, r: number) => () => ({ left: l, right: r }) as DOMRect;
    const proto = HTMLElement.prototype;
    const orig = proto.getBoundingClientRect;
    // Row spans 0..360; every chip sits inside it.
    proto.getBoundingClientRect = function (this: HTMLElement) {
      return (this.tagName === "UL" ? rect(0, 360) : rect(100, 200))();
    };
    try {
      await setup("in_production", "/orders?status=in_production");
      expect(scrollTo).not.toHaveBeenCalled();
    } finally {
      proto.getBoundingClientRect = orig;
    }
  });
});
