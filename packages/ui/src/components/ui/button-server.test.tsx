import { describe, expect, it, vi } from "vitest";
import { Button } from "./button";

// A Server Component may render <Button type="submit"> only if the button carries NO event handler (React refuses one there).
// The category and shop pages do exactly that in their filter bar; a handler on every button once broke /c/{slug} in the browser.
describe("Button on the server", () => {
  it("has no click handler unless there is something to guard or call", () => {
    const el = Button({ type: "submit", children: "Apply" }) as { props: Record<string, unknown> };
    expect(el.props["onClick"]).toBeUndefined();
  });
  it("still guards a loading button and calls a given handler", () => {
    const loading = Button({ loading: true, children: "x" }) as {
      props: { onClick: (e: { preventDefault: () => void }) => void };
    };
    const prevent = vi.fn();
    loading.props.onClick({ preventDefault: prevent });
    expect(prevent).toHaveBeenCalled();
    const fn = vi.fn();
    const live = Button({ onClick: fn, children: "x" }) as {
      props: { onClick: (e: unknown) => void };
    };
    live.props.onClick({});
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
