import { getMessages } from "@korza/i18n";
import { ToastProvider } from "@korza/ui";
import { act, render, screen } from "@testing-library/react";
import { IntlProvider } from "use-intl";
import { describe, expect, it } from "vitest";
import { useDoneToast } from "./done-toast";

const messages = getMessages("en", ["adminToasts"]);

function Caller({ k }: { k: string }) {
  const done = useDoneToast();
  return (
    <button type="button" onClick={() => done(k)}>
      go
    </button>
  );
}

describe("useDoneToast", () => {
  it("shows the sentence of the key as a toast", async () => {
    render(
      <IntlProvider locale="en" messages={messages}>
        <ToastProvider regionLabel="Notifications" dismissLabel="Dismiss">
          <Caller k="moderation.approved" />
        </ToastProvider>
      </IntlProvider>,
    );
    await act(async () => screen.getByRole("button", { name: "go" }).click());
    expect(await screen.findByText("Product approved.")).toBeTruthy();
  });

  it("does nothing, and does not throw, outside a ToastProvider (a component rendered alone)", async () => {
    render(
      <IntlProvider locale="en" messages={messages}>
        <Caller k="moderation.approved" />
      </IntlProvider>,
    );
    await act(async () => screen.getByRole("button", { name: "go" }).click());
    expect(screen.queryByText("Product approved.")).toBeNull();
  });
});
