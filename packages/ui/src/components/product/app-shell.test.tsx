import { House, Package } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppHeader } from "./app-header";
import { AppShell } from "./app-shell";
import { BOTTOM_NAV_MAX_ITEMS, BottomNav, navIcons, type BottomNavItem } from "./bottom-nav";
import { SideNav } from "./side-nav";

const item = (key: string, active = false): BottomNavItem => ({
  key,
  label: `Label ${key}`,
  icon: key === "home" ? House : Package,
  href: `/${key}`,
  active,
});
const items = (n: number) => Array.from({ length: n }, (_, i) => item(i === 0 ? "home" : `p${i}`));

describe("AppHeader", () => {
  it("renders a header landmark with the app name and the actions", () => {
    const out = renderToStaticMarkup(
      <AppHeader appName="Korzapp" appLabel="Seller" actions={<button>Sign out</button>} />,
    );
    expect(out).toContain("<header");
    expect(out).toContain("Korzapp");
    expect(out).toContain("Seller");
    expect(out).toContain("Sign out");
    expect(out).toContain("h-14");
  });

  it("renders without actions or a label", () => {
    const out = renderToStaticMarkup(<AppHeader appName="Korzapp" />);
    expect(out).toContain("Korzapp");
    expect(out).not.toContain("sm:inline");
  });

  it("centres the app label on the logo, not on the text baseline (an image has no baseline)", () => {
    const out = renderToStaticMarkup(
      <AppHeader appName={<img alt="Korzapp" />} appLabel="Admin" />,
    );
    expect(out).toContain("items-center");
    expect(out).not.toContain("items-baseline");
  });
});

describe("navIcons", () => {
  it("gives every destination its own icon", () => {
    const icons = Object.values(navIcons);
    expect(new Set(icons).size).toBe(icons.length);
  });
});

describe("BottomNav", () => {
  const render = (list: readonly BottomNavItem[]) =>
    renderToStaticMarkup(<BottomNav items={list} label="Main navigation" />);

  it("renders nothing for zero or one item", () => {
    expect(render([])).toBe("");
    expect(render(items(1))).toBe("");
  });

  it("renders a labelled nav landmark from two items", () => {
    const out = render(items(2));
    expect(out).toContain("<nav");
    expect(out).toContain('aria-label="Main navigation"');
    expect(out.match(/<li/g)?.length).toBe(2);
  });

  it(`never shows more than ${BOTTOM_NAV_MAX_ITEMS} items`, () => {
    const out = render(items(8));
    expect(out.match(/<li/g)?.length).toBe(BOTTOM_NAV_MAX_ITEMS);
    expect(out).not.toContain("Label p6");
  });

  it("pairs every icon with a visible text label and hides the icon from assistive technology", () => {
    const out = render(items(3));
    expect(out.match(/<svg/g)?.length).toBe(3);
    expect(out.match(/aria-hidden="true"/g)?.length).toBe(3);
    expect(out).toContain("<span>Label home</span>");
  });

  it("marks only the active item as the current page", () => {
    const out = render([item("home", true), item("p1")]);
    expect(out.match(/aria-current="page"/g)?.length).toBe(1);
  });

  it("keeps touch targets at least 48 px and is hidden from md up", () => {
    const out = render(items(2));
    expect(out).toContain("min-h-14");
    expect(out).toContain("md:hidden");
  });

  it("shows a badge only on items that carry one", () => {
    const withBadge = [{ ...item("home"), badge: 7 }, item("p1")];
    const out = render(withBadge);
    expect(out).toContain(">7<");
    expect(out.match(/bg-destructive/g)?.length).toBe(1);
  });
});

describe("SideNav", () => {
  const render = (list: readonly BottomNavItem[]) =>
    renderToStaticMarkup(<SideNav items={list} label="Main navigation" />);

  it("renders nothing for zero or one item", () => {
    expect(render([])).toBe("");
    expect(render(items(1))).toBe("");
  });

  it("renders a labelled nav landmark from two items, with the same rules as BottomNav", () => {
    const out = render(items(2));
    expect(out).toContain("<nav");
    expect(out).toContain('aria-label="Main navigation"');
    expect(out.match(/<li/g)?.length).toBe(2);
    expect(render(items(8)).match(/<li/g)?.length).toBe(BOTTOM_NAV_MAX_ITEMS);
  });

  it("pairs every icon with a visible label, hides the icon, and has 48 px targets", () => {
    const out = render(items(3));
    expect(out.match(/<svg/g)?.length).toBe(3);
    expect(out.match(/aria-hidden="true"/g)?.length).toBe(3);
    expect(out).toContain("<span>Label home</span>");
    expect(out).toContain("min-h-12");
  });

  it("marks only the active item as the current page", () => {
    const out = render([item("home", true), item("p1")]);
    expect(out.match(/aria-current="page"/g)?.length).toBe(1);
  });

  it("is hidden below md and shown from md up, the opposite of BottomNav", () => {
    const side = render(items(2));
    expect(side).toContain("hidden");
    expect(side).toContain("md:block");
    expect(side).not.toContain("md:hidden");
    expect(renderToStaticMarkup(<BottomNav items={items(2)} label="x" />)).toContain("md:hidden");
  });

  it("shows a badge only on items that carry one", () => {
    const withBadge = [{ ...item("home"), badge: "12+" }, item("p1")];
    const out = render(withBadge);
    expect(out).toContain(">12+<");
    expect(out.match(/bg-destructive/g)?.length).toBe(1);
  });
});

describe("AppShell", () => {
  const shell = (n: number) =>
    renderToStaticMarkup(
      <AppShell header={<header>H</header>} navItems={items(n)} navLabel="Main navigation">
        <main id="main-content">Page</main>
      </AppShell>,
    );

  it("puts the header before the page and adds no second main landmark", () => {
    const out = shell(1);
    expect(out.indexOf("<header")).toBeLessThan(out.indexOf("<main"));
    expect(out.match(/<main/g)?.length).toBe(1);
  });

  it("reserves room for the bottom bar only when it is shown", () => {
    expect(shell(1)).not.toContain("pb-20");
    expect(shell(2)).toContain("pb-20");
    expect(shell(2)).toContain("<nav");
  });

  it("shows one nav per breakpoint from the same items: a sidebar and a bottom bar", () => {
    const out = shell(2);
    expect(out.match(/<nav/g)?.length).toBe(2);
    expect(out.match(/md:hidden/g)?.length).toBe(1);
    expect(out.match(/md:block/g)?.length).toBe(1);
    expect(out.match(/<li/g)?.length).toBe(4);
  });

  it("renders neither nav, and reserves no room, with a single destination", () => {
    const out = shell(1);
    expect(out).not.toContain("<nav");
    expect(out).not.toContain("md:pb-0");
  });

  it("puts the sidebar before the page content and the header before both", () => {
    const out = shell(2);
    expect(out.indexOf("<header")).toBeLessThan(out.indexOf("<nav"));
    expect(out.indexOf("<nav")).toBeLessThan(out.indexOf("<main"));
  });
});
