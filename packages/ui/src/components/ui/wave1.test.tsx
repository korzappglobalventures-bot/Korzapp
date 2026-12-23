// @vitest-environment jsdom
// Wave 1 shared UI foundation: confirm dialog, form controls, feedback, states, page frame, tabs and pills.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppHeader } from "../product/app-header";
import { AppShell } from "../product/app-shell";
import { navIcons } from "../product/bottom-nav";
import { EmptyState } from "../product/empty-state";
import { BackLink, PageHeader } from "../product/page-header";
import { ErrorState, ForbiddenState, NotFoundState } from "../product/state-views";
import { StatusChip } from "../product/status-chip";
import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { ConfirmDialog } from "./confirm-dialog";
import { Field } from "./field";
import { FileInput } from "./file-input";
import { FilterPills } from "./filter-pills";
import { FormMessage } from "./form-message";
import { MoneyInput } from "./money-input";
import { RadioGroup } from "./radio";
import { Select } from "./select";
import { Tabs } from "./tabs";
import { ToastProvider, useToast } from "./toast";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Button destructive", () => {
  it("uses the destructive tokens, darkening on hover", () => {
    render(<Button variant="destructive">Delete</Button>);
    const cls = screen.getByRole("button").className;
    expect(cls).toContain("bg-destructive");
    expect(cls).toContain("hover:bg-destructive-hover");
  });
});

describe("ConfirmDialog", () => {
  it("names the act, orders Cancel before the act, and closes after the promise resolves", async () => {
    const user = userEvent.setup();
    let resolve: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    render(
      <ConfirmDialog
        trigger={<Button>Delete</Button>}
        title="Delete this product?"
        description="This cannot be undone."
        confirmLabel="Delete product"
        pendingLabel="Deleting…"
        cancelLabel="Keep product"
        tone="destructive"
        onConfirm={onConfirm}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog");
    const buttons = Array.from(dialog.querySelectorAll("button")).map((b) => b.textContent);
    expect(buttons).toEqual(["Keep product", "Delete product"]);
    const confirm = screen.getByRole("button", { name: "Delete product" });
    expect(confirm.className).toContain("bg-destructive");
    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: /Deleting/ }).getAttribute("aria-busy")).toBe("true");
    expect(
      (screen.getByRole("button", { name: "Keep product" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await act(async () => resolve());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("closes an uncontrolled dialog after a plain handler", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        trigger={<Button>Archive</Button>}
        title="Archive this product?"
        confirmLabel="Archive product"
        cancelLabel="Cancel"
        onConfirm={onConfirm}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Archive" }));
    await user.click(screen.getByRole("button", { name: "Archive product" }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("stays open and shows the error when the act fails", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [error, setError] = useState<string | null>(null);
      return (
        <ConfirmDialog
          open
          title="Reject?"
          confirmLabel="Reject application"
          cancelLabel="Cancel"
          error={error}
          onConfirm={() =>
            Promise.reject(new Error("x")).catch((e) => {
              setError("Could not reject. Try again.");
              throw e;
            })
          }
        />
      );
    }
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Reject application" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Could not reject. Try again.",
    );
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });
});

describe("form controls", () => {
  it("Checkbox is teal through accent-color and labels the whole row", () => {
    render(<Checkbox label="Send updates" hint="Only about your orders" />);
    const box = screen.getByRole("checkbox", { name: "Send updates" });
    expect(box.className).toContain("accent-primary");
    expect(box.getAttribute("aria-describedby")).toBeTruthy();
    expect((box as HTMLInputElement).checked).toBe(false);
  });

  it("RadioGroup is a fieldset with a legend, required mark and the shared error row", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <RadioGroup
        legend="Who delivers?"
        name="mode"
        required
        error="Choose who delivers"
        value={null}
        onValueChange={onValueChange}
        options={[
          { value: "self", label: "I deliver" },
          { value: "pickup", label: "Customer picks up" },
        ]}
      />,
    );
    const group = screen.getByRole("group", { name: /Who delivers/ });
    expect(group.getAttribute("aria-invalid")).toBe("true");
    // aria-required is not allowed on a group (axe aria-allowed-attr, critical): the radios say it instead
    expect(group.hasAttribute("aria-required")).toBe(false);
    expect((screen.getByLabelText("I deliver") as HTMLInputElement).required).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("Choose who delivers");
    await user.click(screen.getByLabelText("Customer picks up"));
    expect(onValueChange).toHaveBeenCalledWith("pickup");
  });

  it("Field marks optional fields with the app's words only when asked", () => {
    render(
      <Field label="Landmark" optionalLabel="(optional)">
        {(c) => (
          <Select {...c}>
            <option>a</option>
          </Select>
        )}
      </Field>,
    );
    expect(screen.getByText("(optional)")).toBeTruthy();
    const select = screen.getByRole("combobox", { name: /Landmark/ });
    expect(select.className).toContain("text-base");
    expect(select.className).toContain("appearance-none");
  });

  it("FileInput shows the app's words and the chosen file name, never the native text", async () => {
    const user = userEvent.setup();
    const onFilesChange = vi.fn();
    const { container } = render(
      <Field label="PAN card" hint="JPG or PDF">
        {(c) => (
          <FileInput
            {...c}
            buttonLabel="Choose file"
            noFileLabel="No file yet"
            onFilesChange={onFilesChange}
          />
        )}
      </Field>,
    );
    const button = screen.getByRole("button", { name: "PAN card" });
    expect(button.textContent).toContain("Choose file");
    expect(screen.getByText("No file yet")).toBeTruthy();
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    await user.upload(input, new File(["x"], "pan.pdf", { type: "application/pdf" }));
    expect(onFilesChange).toHaveBeenCalledWith([expect.objectContaining({ name: "pan.pdf" })]);
    expect(screen.getByText("pan.pdf")).toBeTruthy();
    expect(button.getAttribute("aria-describedby")).toMatch(/hint .*-chosen$/);
  });

  it("MoneyInput takes rupees, gives paise and groups on blur", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [p, setP] = useState<number | null>(null);
      return (
        <>
          <MoneyInput aria-label="Price" valuePaise={p} onValuePaiseChange={setP} />
          <output>{String(p)}</output>
        </>
      );
    }
    render(<Harness />);
    const input = screen.getByRole("textbox", { name: "Price" }) as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.inputMode).toBe("decimal");
    await user.type(input, "105000.5e");
    expect(screen.getByRole("status").textContent).toBe("10500050");
    await user.tab();
    expect(input.value).toBe("1,05,000.50");
    await user.click(input);
    expect(input.value).toBe("105000.50");
  });
});

describe("feedback", () => {
  it("FormMessage is polite for success and an alert for errors, and keeps its region when empty", () => {
    const { rerender } = render(<FormMessage tone="success">{null}</FormMessage>);
    expect(screen.getByRole("status").className).toContain("sr-only");
    rerender(<FormMessage tone="success">Saved</FormMessage>);
    expect(screen.getByRole("status").textContent).toBe("Saved");
    rerender(<FormMessage tone="error">Could not save</FormMessage>);
    expect(screen.getByRole("alert").textContent).toBe("Could not save");
  });

  it("Toast is announced politely, runs its action and closes by itself", async () => {
    vi.useFakeTimers();
    const undo = vi.fn();
    function Trigger() {
      const { toast } = useToast();
      return (
        <button
          type="button"
          onClick={() =>
            toast({ message: "Product archived", action: { label: "Undo", onClick: undo } })
          }
        >
          Archive
        </button>
      );
    }
    render(
      <ToastProvider regionLabel="Notifications" dismissLabel="Dismiss" duration={4000}>
        <Trigger />
      </ToastProvider>,
    );
    const region = screen.getByRole("region", { name: "Notifications" });
    expect(region.querySelector('[aria-live="polite"]')).toBeTruthy();
    const archive = screen.getByRole("button", { name: "Archive" });
    archive.focus();
    fireEvent.click(archive);
    expect(screen.getByText("Product archived")).toBeTruthy();
    expect(document.activeElement).toBe(archive); // never steals focus
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    expect(screen.queryByText("Product archived")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    act(() => vi.advanceTimersByTime(4100));
    expect(screen.queryByText("Product archived")).toBeNull();
  });

  it("useToast outside a provider fails loudly", () => {
    function Bad() {
      useToast();
      return null;
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Bad />)).toThrow(/ToastProvider/);
  });
});

describe("states", () => {
  it("ErrorState is an alert with a retry only when given", async () => {
    const onRetry = vi.fn();
    render(
      <ErrorState
        title="Could not load orders"
        hint="Check your connection"
        retryLabel="Try again"
        onRetry={onRetry}
        headingLevel={1}
      />,
    );
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Could not load orders" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("ForbiddenState and NotFoundState offer a way back and no retry", () => {
    render(
      <>
        <ForbiddenState title="You do not have access" back={<a href="/">Home</a>} />
        <NotFoundState
          title="Ticket not found"
          back={<a href="/support">All tickets</a>}
          links={<a href="/search">Search</a>}
        />
      </>,
    );
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    expect(screen.getByRole("link", { name: "Home" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "All tickets" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search" })).toBeTruthy();
  });

  it("EmptyState shows a secondary action beside the main one", () => {
    render(
      <EmptyState
        title="No orders match"
        action={<a href="/o">Browse</a>}
        secondaryAction={<button type="button">Clear filters</button>}
      />,
    );
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
  });
});

describe("page frame", () => {
  it("PageHeader has one h1, the back link above it and a capped intro", () => {
    render(
      <PageHeader
        back={<BackLink href="/orders">All orders</BackLink>}
        title="Order K-1001"
        description="Placed today"
        actions={<Button>Print</Button>}
      />,
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const back = screen.getByRole("link", { name: "All orders" });
    expect(back.className).toContain("--target-min");
    expect(screen.getByText("Placed today").className).toContain("max-w-[70ch]");
  });

  it("BackLink can wrap a router link", () => {
    render(
      <BackLink asChild>
        <a href="/more" data-router="yes">
          Back to More
        </a>
      </BackLink>,
    );
    const link = screen.getByRole("link", { name: "Back to More" });
    expect(link.getAttribute("data-router")).toBe("yes");
    expect(link.querySelector("svg")).toBeTruthy();
  });
});

describe("Tabs", () => {
  function Harness() {
    const [tab, setTab] = useState<"a" | "b" | "c">("a");
    return (
      <Tabs
        label="Sections"
        value={tab}
        onValueChange={setTab}
        tabs={[
          { value: "a", label: "Alerts" },
          { value: "b", label: "Bank" },
          { value: "c", label: "COD" },
        ]}
      >
        <p>Panel {tab}</p>
      </Tabs>
    );
  }

  it("has a roving tabindex, arrow and Home/End keys, and one panel", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    const panel = screen.getByRole("tabpanel");
    for (const t of tabs) expect(t.getAttribute("aria-controls")).toBe(panel.id);
    tabs[0]!.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Bank" }).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Bank");
    await user.keyboard("{End}");
    expect(screen.getByText("Panel c")).toBeTruthy();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByText("Panel a")).toBeTruthy();
    await user.keyboard("{Home}{ArrowLeft}");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(
      screen.getByRole("tab", { name: "COD" }).id,
    );
  });
});

describe("FilterPills", () => {
  it("single mode presses exactly one", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <FilterPills
        label="Status"
        value="all"
        onValueChange={onValueChange}
        options={[
          { value: "all", label: "All" },
          { value: "pending", label: "Pending", count: 4 },
        ]}
      />,
    );
    expect(screen.getByRole("group", { name: "Status" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: /Pending/ }));
    expect(onValueChange).toHaveBeenCalledWith("pending");
  });

  it("multi mode toggles", async () => {
    const user = userEvent.setup();
    const onValuesChange = vi.fn();
    render(
      <FilterPills
        mode="multi"
        label="Mode"
        values={["self"]}
        onValuesChange={onValuesChange}
        options={[
          { value: "self", label: "Self" },
          { value: "pickup", label: "Pickup" },
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Self" }));
    expect(onValuesChange).toHaveBeenLastCalledWith([]);
    await user.click(screen.getByRole("button", { name: "Pickup" }));
    expect(onValuesChange).toHaveBeenLastCalledWith(["self", "pickup"]);
  });
});

describe("StatusChip", () => {
  it("never prints a raw code", () => {
    render(
      <>
        <StatusChip
          machine="seller"
          status="kyc_pending"
          label="status.seller.kyc_pending"
          fallbackLabel="Other status"
        />
        <StatusChip machine="seller" status="brand_new_state" />
      </>,
    );
    expect(screen.getByText("Other status")).toBeTruthy();
    expect(screen.getByText("Brand new state")).toBeTruthy();
    expect(screen.queryByText(/kyc_pending/)).toBeNull();
  });
});

describe("print", () => {
  it("marks the app chrome so print styles can hide it", () => {
    const { container } = render(
      <AppShell
        header={<AppHeader appName="Korzapp" />}
        navLabel="Main"
        navItems={[
          { key: "o", href: "/o", label: "Orders", icon: navIcons.orders },
          { key: "p", href: "/p", label: "Payments", icon: navIcons.payments },
        ]}
      >
        <main>Invoice</main>
      </AppShell>,
    );
    const hidden = container.querySelectorAll('[data-print="hide"]');
    expect(hidden.length).toBe(3); // header, side nav, bottom nav
    expect(screen.getByText("Invoice").closest('[data-print="hide"]')).toBeNull();
  });
});
