import { getMessages } from "@korza/i18n";
import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "use-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PwaUpdateBanner } from "./pwa-update-banner";
import { UpdateBanner } from "./update-banner";
import { usePwaUpdate } from "./use-pwa-update";

type Listener = (event?: unknown) => void;
const wb = vi.hoisted(() => ({
  listeners: {} as Record<string, Listener>,
  register: vi.fn(),
  messageSkipWaiting: vi.fn(),
  instances: 0,
}));

vi.mock("workbox-window", () => ({
  Workbox: class {
    constructor() {
      wb.instances += 1;
    }
    addEventListener(name: string, listener: Listener) {
      wb.listeners[name] = listener;
    }
    register = wb.register;
    messageSkipWaiting = wb.messageSkipWaiting;
  },
}));

function setServiceWorker(present: boolean) {
  if (present) Object.defineProperty(navigator, "serviceWorker", { value: {}, configurable: true });
  else Reflect.deleteProperty(navigator, "serviceWorker");
}

const intl = (node: React.ReactNode, locale: "en" | "hi" = "en") => (
  <IntlProvider locale={locale} messages={getMessages(locale, ["pwa"])}>
    {node}
  </IntlProvider>
);

beforeEach(() => {
  wb.listeners = {};
  wb.instances = 0;
  wb.register.mockReset().mockResolvedValue(undefined);
  wb.messageSkipWaiting.mockReset();
  vi.stubEnv("PROD", true);
  setServiceWorker(true);
});

describe("usePwaUpdate", () => {
  it("registers once and reports a waiting worker", () => {
    const { result } = renderHook(() => usePwaUpdate());
    expect(wb.register).toHaveBeenCalledTimes(1);
    expect(result.current.updateReady).toBe(false);
    act(() => wb.listeners["waiting"]?.());
    expect(result.current.updateReady).toBe(true);
  });

  it("reload asks the waiting worker to take over, then reloads on controlling", () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    const { result } = renderHook(() => usePwaUpdate());
    act(() => wb.listeners["waiting"]?.());
    act(() => result.current.reload());
    expect(wb.messageSkipWaiting).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    wb.listeners["controlling"]?.();
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("dismiss hides the banner without reloading", () => {
    const { result } = renderHook(() => usePwaUpdate());
    act(() => wb.listeners["waiting"]?.());
    act(() => result.current.dismiss());
    expect(result.current.updateReady).toBe(false);
    expect(wb.messageSkipWaiting).not.toHaveBeenCalled();
  });

  it("does nothing in dev builds or without service worker support", () => {
    vi.stubEnv("PROD", false);
    renderHook(() => usePwaUpdate());
    expect(wb.instances).toBe(0);
    vi.stubEnv("PROD", true);
    setServiceWorker(false);
    renderHook(() => usePwaUpdate());
    expect(wb.instances).toBe(0);
  });

  it("survives a failed registration", async () => {
    wb.register.mockRejectedValue(new Error("nope"));
    const { result } = renderHook(() => usePwaUpdate());
    await act(async () => {});
    expect(result.current.updateReady).toBe(false);
  });
});

describe("update banner", () => {
  it("shows nothing until an update waits, then offers Reload and Later", async () => {
    const user = userEvent.setup();
    render(intl(<PwaUpdateBanner />));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => wb.listeners["waiting"]?.());
    expect(screen.getByRole("status").textContent).toContain("New version available");
    await user.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("Reload calls the handler", async () => {
    const user = userEvent.setup();
    const onReload = vi.fn();
    render(intl(<UpdateBanner onReload={onReload} onLater={vi.fn()} />));
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("is available in Hindi", () => {
    render(intl(<UpdateBanner onReload={vi.fn()} onLater={vi.fn()} />, "hi"));
    expect(screen.getByRole("button", { name: "रीलोड करें" })).toBeTruthy();
  });
});
