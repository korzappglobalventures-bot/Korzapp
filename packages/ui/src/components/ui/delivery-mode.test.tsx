// @vitest-environment jsdom
// Delivery mode blocks (MISSING.md item 25, DESIGN 2.3): the code keypad and the sync strip.
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeKeypad } from "./code-keypad";
import { Field } from "./field";
import { SyncStrip, useOnlineStatus } from "./sync-strip";

afterEach(() => cleanup());

function Pad({ disabled, onChange }: { disabled?: boolean; onChange?: (v: string) => void }) {
  const [code, setCode] = useState("");
  return (
    <Field label="Customer's code" error={code === "000000" ? "That code is not right" : undefined}>
      {(control) => (
        <CodeKeypad
          {...control}
          value={code}
          onValueChange={(v) => {
            setCode(v);
            onChange?.(v);
          }}
          maxDigits={6}
          deleteLabel="Delete last digit"
          clearLabel="Clear code"
          disabled={disabled}
        />
      )}
    </Field>
  );
}

describe("CodeKeypad", () => {
  it("types digits from the keys, deletes one and clears all", async () => {
    const user = userEvent.setup();
    render(<Pad />);
    const field = screen.getByLabelText("Customer's code") as HTMLInputElement;
    for (const k of ["4", "2", "7"]) await user.click(screen.getByRole("button", { name: k }));
    expect(field.value).toBe("427");
    await user.click(screen.getByRole("button", { name: "Delete last digit" }));
    expect(field.value).toBe("42");
    await user.click(screen.getByRole("button", { name: "Clear code" }));
    expect(field.value).toBe("");
  });

  it("stops at the code length and turns the digit keys off when full", async () => {
    const user = userEvent.setup();
    render(<Pad />);
    for (const k of ["1", "2", "3", "4", "5", "6", "7"])
      await user.click(screen.getByRole("button", { name: k }));
    expect((screen.getByLabelText("Customer's code") as HTMLInputElement).value).toBe("123456");
    expect((screen.getByRole("button", { name: "0" }) as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Delete last digit" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("is a 4 x 3 pad of 64 px keys and a display that raises no phone keyboard", () => {
    const { container } = render(<Pad />);
    const keys = container.querySelectorAll("[data-code-keypad] > button");
    expect(keys).toHaveLength(12);
    for (const k of keys) expect(k.className).toContain("min-h-16");
    const field = screen.getByLabelText("Customer's code");
    expect(field.getAttribute("inputmode")).toBe("none");
    expect(field.getAttribute("type")).toBe("text");
  });

  it("keeps only digits when typed or pasted into the display", () => {
    const onChange = vi.fn();
    render(<Pad onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Customer's code"), { target: { value: "12-34 5678" } });
    expect(onChange).toHaveBeenLastCalledWith("123456");
  });

  it("ties the field error to the display and turns every key off when disabled", () => {
    const { rerender } = render(<Pad />);
    fireEvent.change(screen.getByLabelText("Customer's code"), { target: { value: "000000" } });
    const field = screen.getByLabelText("Customer's code");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toContain("That code is not right");
    rerender(<Pad disabled />);
    for (const b of screen.getAllByRole("button"))
      expect((b as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("SyncStrip", () => {
  const labels = {
    online: "Online",
    offline: "Offline: codes are checked when you are back online",
    syncing: "Updating…",
    pending: "3 waiting to send",
    syncNow: "Sync now",
  };

  it("says online with words in a polite status region, and Sync now re-reads", async () => {
    const user = userEvent.setup();
    const onSyncNow = vi.fn();
    render(<SyncStrip online labels={labels} onSyncNow={onSyncNow} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toContain("Online");
    await user.click(screen.getByRole("button", { name: "Sync now" }));
    expect(onSyncNow).toHaveBeenCalledOnce();
  });

  it("offline: says so, turns Sync now off and never hides pending work", () => {
    const { container } = render(
      <SyncStrip online={false} pendingCount={3} labels={labels} onSyncNow={() => {}} />,
    );
    expect(screen.getByRole("status").textContent).toContain("Offline");
    expect(screen.getByRole("status").textContent).toContain("3 waiting to send");
    expect((screen.getByRole("button", { name: "Sync now" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(container.querySelector("[data-sync-state]")?.getAttribute("data-sync-state")).toBe(
      "offline",
    );
  });

  it("while syncing shows the syncing words and no pending line at zero", () => {
    render(<SyncStrip online syncing pendingCount={0} labels={labels} onSyncNow={() => {}} />);
    expect(screen.getByRole("status").textContent).toBe("Updating…");
    expect((screen.getByRole("button", { name: "Sync now" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("has no Sync now button without a handler", () => {
    render(<SyncStrip online labels={labels} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("useOnlineStatus follows the browser's online and offline events", () => {
    const spy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const { result } = renderHook(() => useOnlineStatus());
    expect(result.current).toBe(true);
    spy.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(result.current).toBe(false);
    spy.mockRestore();
  });
});
