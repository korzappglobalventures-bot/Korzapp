import { toNationalDigits } from "@korza/shared";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Alert } from "./alert";
import { Button } from "./button";
import { DigitsInput } from "./digits-input";
import { Field } from "./field";
import { Input } from "./input";

const html = (el: ReactElement) => renderToStaticMarkup(el);
type AnyProps = Record<string, (...args: unknown[]) => unknown>;
const props = (el: ReactElement) => el.props as AnyProps;

describe("Field", () => {
  it("links the label, hint and error to the control", () => {
    const out = html(
      <Field label="Mobile number" hint="We will text you" error="Enter a valid number" required>
        {(c) => <Input {...c} />}
      </Field>,
    );
    const id = /<input[^>]*\sid="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`for="${id}"`);
    expect(out).toContain(`aria-describedby="${id}-hint ${id}-error"`);
    expect(out).toContain('aria-invalid="true"');
    expect(out).toContain('aria-required="true"');
    expect(out).toContain(`id="${id}-error"`);
    expect(out).toContain('role="alert"');
  });

  it("adds no aria-invalid or error region when there is no error", () => {
    const out = html(<Field label="Name">{(c) => <Input {...c} />}</Field>);
    expect(out).not.toContain('aria-invalid="');
    expect(out).not.toContain('role="alert"');
    expect(out).not.toContain('aria-describedby="');
  });

  it("hides the required asterisk from assistive technology", () => {
    expect(
      html(
        <Field label="Name" required>
          {(c) => <Input {...c} />}
        </Field>,
      ),
    ).toContain('<span aria-hidden="true"> *</span>');
  });
});

describe("DigitsInput", () => {
  const render = (extra: Partial<Parameters<typeof DigitsInput>[0]> = {}) => {
    const onValueChange = vi.fn();
    const el = DigitsInput({ value: "", onValueChange, maxDigits: 6, ...extra });
    return { el, onValueChange };
  };

  it("is never type=number and asks for the numeric keypad", () => {
    const out = html(<DigitsInput value="" onValueChange={() => {}} maxDigits={6} />);
    expect(out).toContain('type="text"');
    expect(out).toContain('inputMode="numeric"');
    expect(out).not.toContain('type="number"');
    expect(out).not.toContain("maxLength");
  });

  it("strips non-digits typed or autofilled and caps the length", () => {
    const { el, onValueChange } = render();
    props(el)["onChange"]?.({ target: { value: "12a3-4 56789" } });
    expect(onValueChange).toHaveBeenCalledWith("123456");
  });

  it("drops a pasted +91 when given the phone sanitiser", () => {
    const { el, onValueChange } = render({ maxDigits: 10, sanitize: toNationalDigits });
    props(el)["onChange"]?.({ target: { value: "+91 98765 43210" } });
    expect(onValueChange).toHaveBeenCalledWith("9876543210");
  });
});

describe("Button", () => {
  it("blocks activation and flags itself busy while loading, without using the disabled attribute", () => {
    const onClick = vi.fn();
    const preventDefault = vi.fn();
    const el = Button({ loading: true, onClick, children: "Sending…" });
    expect(props(el)["aria-disabled"]).toBe(true);
    expect(props(el)["aria-busy"]).toBe(true);
    expect(props(el)["disabled"]).toBeUndefined();
    props(el)["onClick"]?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("passes clicks through when idle and defaults to type=button so it never submits by accident", () => {
    const onClick = vi.fn();
    const el = Button({ onClick, children: "Go" });
    props(el)["onClick"]?.({ preventDefault: () => {} });
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(html(<Button>Go</Button>)).toContain('type="button"');
  });

  it("keeps the 44 px touch target by default", () => {
    expect(html(<Button>Go</Button>)).toContain("h-11");
  });
});

describe("Alert", () => {
  it("announces errors assertively and other messages politely", () => {
    expect(html(<Alert variant="error">Bad</Alert>)).toContain('role="alert"');
    expect(html(<Alert variant="success">Ok</Alert>)).toContain('role="status"');
    expect(html(<Alert>Info</Alert>)).toContain('role="status"');
  });

  it("never relies on colour alone: it always renders an icon", () => {
    for (const variant of ["error", "success", "info"] as const) {
      expect(html(<Alert variant={variant}>x</Alert>)).toContain("<svg");
    }
  });
});
