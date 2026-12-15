// @vitest-environment jsdom
// Dialog/Sheet/AlertDialog render into a document.body Portal, so unlike the rest of this
// package's tests (SSR string rendering via renderToStaticMarkup), these need a real DOM.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./dialog";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "./sheet";
import { PaginationNav } from "../product/pagination-nav";

afterEach(() => {
  cleanup();
});

describe("Dialog", () => {
  it("is closed until its trigger is clicked, then shows title and description", async () => {
    const user = userEvent.setup();
    render(
      <Dialog>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent>
          <DialogTitle>Delete item</DialogTitle>
          <DialogDescription>This cannot be undone.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByText("Open"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Delete item")).toBeTruthy();
    expect(screen.getByText("This cannot be undone.")).toBeTruthy();
  });

  it('gives the close button a 44 px hit target and a default label of "Close"', () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Edit</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const closeBtn = screen.getByRole("button", { name: "Close" });
    expect(closeBtn.className).toContain("min-h-[max(2.75rem,");
    expect(closeBtn.className).toContain("min-w-[max(2.75rem,");
  });

  it("closes on Escape and when the close button is clicked", async () => {
    const user = userEvent.setup();
    render(
      <Dialog defaultOpen>
        <DialogContent closeLabel="बंद करें">
          <DialogTitle>Edit</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Edit</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("Sheet", () => {
  for (const side of ["right", "left", "bottom", "top"] as const) {
    it(`slides in from the ${side} on open`, () => {
      render(
        <Sheet defaultOpen>
          <SheetContent side={side}>
            <SheetTitle>Order #123</SheetTitle>
          </SheetContent>
        </Sheet>,
      );
      expect(screen.getByRole("dialog").className).toContain(`slide-in-from-${side}`);
    });
  }

  it("opens from its trigger and closes on Escape", async () => {
    const user = userEvent.setup();
    render(
      <Sheet>
        <SheetTrigger>Open sheet</SheetTrigger>
        <SheetContent>
          <SheetTitle>Order #123</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByText("Open sheet"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("gives the close button a 44 px hit target", () => {
    render(
      <Sheet defaultOpen>
        <SheetContent>
          <SheetTitle>Order #123</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const closeBtn = screen.getByRole("button", { name: "Close" });
    expect(closeBtn.className).toContain("min-h-[max(2.75rem,");
    expect(closeBtn.className).toContain("min-w-[max(2.75rem,");
  });
});

describe("AlertDialog", () => {
  it("opens from its trigger and fires Action/Cancel", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <AlertDialog>
        <AlertDialogTrigger>Open</AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this seller?</AlertDialogTitle>
            <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onAction}>
              Delete seller
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    );
    await user.click(screen.getByText("Open"));
    expect(screen.getByText("Delete this seller?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Delete seller" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("styles a destructive Action via buttonVariants", () => {
    render(
      <AlertDialog defaultOpen>
        <AlertDialogContent>
          <AlertDialogTitle>Delete</AlertDialogTitle>
          <AlertDialogAction variant="destructive">Delete</AlertDialogAction>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
        </AlertDialogContent>
      </AlertDialog>,
    );
    expect(screen.getByRole("button", { name: "Delete" }).className).toContain("bg-destructive");
    expect(screen.getByRole("button", { name: "Cancel" }).className).not.toContain(
      "bg-destructive",
    );
  });
});

describe("PaginationNav", () => {
  it("renders plain <a href> links by default (existing storefront behaviour, unchanged)", () => {
    render(
      <PaginationNav
        label="Pages"
        prev={{ href: "/c/foo?page=1", label: "Previous" }}
        next={{ href: "/c/foo?page=3", label: "Next" }}
        status="Showing 20 of 100"
      />,
    );
    const prevLink = screen.getByRole("link", { name: "Previous" });
    expect(prevLink.getAttribute("href")).toBe("/c/foo?page=1");
    expect(prevLink.getAttribute("rel")).toBe("prev");
    const nextLink = screen.getByRole("link", { name: "Next" });
    expect(nextLink.getAttribute("rel")).toBe("next");
    expect(screen.getByText("Showing 20 of 100")).toBeTruthy();
  });

  it("renders nothing when both sides are absent and showStatusWhenEmpty is not set", () => {
    const { container } = render(<PaginationNav label="Pages" status="Showing 12 of 12" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the status alone when both sides are absent and showStatusWhenEmpty is set", () => {
    render(<PaginationNav label="Pages" status="Showing 12 of 12" showStatusWhenEmpty />);
    expect(screen.getByText("Showing 12 of 12")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("routes each side through a supplied renderLink instead of a plain <a>", () => {
    render(
      <PaginationNav
        label="Pages"
        prev={{ href: "#", label: "Previous" }}
        next={{ href: "#", label: "Next" }}
        renderLink={({ side, label }) => (
          <button type="button">
            {side}:{label}
          </button>
        )}
      />,
    );
    expect(screen.getByRole("button", { name: "prev:Previous" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "next:Next" })).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
