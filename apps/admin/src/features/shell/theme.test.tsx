import { getMessages } from "@korza/i18n";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "use-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeSwitch, readTheme, usePanelTheme } from "./theme";

const messages = getMessages("en", ["common"]);

function Harness() {
  const [theme, setTheme] = usePanelTheme();
  return <ThemeSwitch theme={theme} onChange={setTheme} />;
}
const mount = () =>
  render(
    <IntlProvider locale="en" messages={messages}>
      <Harness />
    </IntlProvider>,
  );

let systemDark = false;
beforeEach(() => {
  window.localStorage.clear();
  systemDark = false;
  vi.stubGlobal(
    "matchMedia",
    vi.fn((q: string) => ({
      matches: q.includes("dark") && systemDark,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.classList.remove("dark");
});

describe("admin theme (class A 17)", () => {
  it("follows the device by default", () => {
    systemDark = true;
    mount();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(
      screen.getByRole("button", { name: "Theme: same as this device. Switch to light" }),
    ).toBeTruthy();
  });

  it("switches system, light, dark and remembers the choice", async () => {
    const user = userEvent.setup();
    mount();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    await user.click(screen.getByRole("button", { name: /Switch to light/ }));
    expect(readTheme()).toBe("light");
    await user.click(screen.getByRole("button", { name: /Switch to dark/ }));
    expect(readTheme()).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("removes the dark class when the signed-in shell goes away", () => {
    window.localStorage.setItem("korza.admin.theme", "dark");
    const view = mount();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    view.unmount();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
