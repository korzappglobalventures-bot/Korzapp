import { getMessages } from "@korza/i18n";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "use-intl";
import { describe, expect, it } from "vitest";
import { GroupedNav } from "./grouped-nav";
import { NAV_GROUPS } from "./nav-config";

const messages = getMessages("en", ["common"]);

async function renderNav(pathname: string, badges = {}) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <GroupedNav groups={NAV_GROUPS} pathname={pathname} badges={badges} />,
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <IntlProvider locale="en" messages={messages}>
      <RouterProvider router={router} />
    </IntlProvider>,
  );
  await screen.findAllByRole("button");
}

describe("GroupedNav", () => {
  it("lists every real admin screen and leaves out the two mock ones", () => {
    const targets = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.to));
    expect(new Set(targets).size).toBe(targets.length);
    expect(targets).not.toContain("/trust");
    expect(targets).not.toContain("/content");
    expect(targets.length).toBeGreaterThanOrEqual(26);
  });

  it("opens the group that holds the current page and keeps the others closed", async () => {
    await renderNav("/kyc/abc");
    const sellers = screen.getByRole("button", { name: /Sellers & catalog/ });
    const finance = screen.getByRole("button", { name: /Finance & payments/ });
    expect(sellers.getAttribute("aria-expanded")).toBe("true");
    expect(finance.getAttribute("aria-expanded")).toBe("false");
    const current = screen.getByRole("link", { name: "KYC queue" });
    expect(current.getAttribute("aria-current")).toBe("page");
  });

  it("expands and collapses a group", async () => {
    await renderNav("/");
    const finance = screen.getByRole("button", { name: /Finance & payments/ });
    expect(screen.queryByRole("link", { name: "Fees" })).toBeNull();
    await userEvent.setup().click(finance);
    expect(finance.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: "Fees" })).toBeTruthy();
    await userEvent.setup().click(finance);
    expect(screen.queryByRole("link", { name: "Fees" })).toBeNull();
  });

  it("shows a queue count on the item and on a collapsed group", async () => {
    await renderNav("/", { kyc: 3 });
    const sellers = screen.getByRole("button", { name: /Sellers & catalog/ });
    expect(within(sellers).getByText("3")).toBeTruthy();
    await userEvent.setup().click(sellers);
    const link = screen.getByRole("link", { name: /KYC queue/ });
    expect(within(link).getByText("3")).toBeTruthy();
    expect(within(sellers).queryByText("3")).toBeNull();
  });
});
