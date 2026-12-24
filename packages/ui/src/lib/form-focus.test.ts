// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { focusFirstInvalid } from "./form-focus";

function form(html: string) {
  const f = document.createElement("form");
  f.innerHTML = html;
  document.body.append(f);
  return f;
}

describe("focusFirstInvalid", () => {
  it("focuses the first aria-invalid control in document order and scrolls it to the centre", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const f = form(
      '<input id="a" /><select id="b" aria-invalid="true"></select><input id="c" aria-invalid="true" />',
    );
    const el = focusFirstInvalid(f);
    expect(el?.id).toBe("b");
    expect(document.activeElement?.id).toBe("b");
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "center" }));
  });
  it("finds a control failing native constraints", () => {
    const f = form('<input id="ok" value="x" required /><input id="empty" required />');
    expect(focusFirstInvalid(f)?.id).toBe("empty");
  });
  it("goes into an invalid fieldset", () => {
    const f = form(
      '<fieldset aria-invalid="true"><input type="radio" id="r1" name="r" /></fieldset>',
    );
    expect(focusFirstInvalid(f)?.id).toBe("r1");
  });
  it("skips a hidden native file input and finds the FileInput button marked data-invalid", () => {
    const f = form(
      '<input type="file" hidden required /><button type="button" id="pick" data-invalid="true">Choose</button>',
    );
    expect(focusFirstInvalid(f)?.id).toBe("pick");
  });
  it("returns null when everything is valid", () => {
    expect(focusFirstInvalid(form('<input value="x" />'))).toBeNull();
    expect(focusFirstInvalid(null)).toBeNull();
  });
});
