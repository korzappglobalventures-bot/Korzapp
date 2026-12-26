import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShopStory } from "./shop-story";

const props = { heading: "Story", note: "Written by the seller" };

describe("ShopStory", () => {
  it("renders seller text as escaped plain text, never as HTML", () => {
    const out = renderToStaticMarkup(
      <ShopStory
        {...props}
        story={'Hello <script>alert(1)</script> <b>bold</b> <a href="https://evil.test">x</a>'}
      />,
    );
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<b>");
    expect(out).not.toContain("<a ");
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(out).toContain("Written by the seller");
  });
  it("keeps line breaks through CSS, not <br>", () => {
    const out = renderToStaticMarkup(<ShopStory {...props} story={"one\ntwo"} />);
    expect(out).toContain("whitespace-pre-line");
    expect(out).toContain("one\ntwo");
  });
  // Changed on purpose in wave 2 (storefront-discovery-25): no story, no card.
  it("renders nothing when there is no story", () => {
    expect(renderToStaticMarkup(<ShopStory {...props} story={null} />)).toBe("");
    expect(renderToStaticMarkup(<ShopStory {...props} story={"  "} />)).toBe("");
  });
});
