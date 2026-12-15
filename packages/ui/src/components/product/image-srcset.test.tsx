import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Gallery } from "./gallery";
import { ProductCard } from "./product-card";

const SRCSET = "https://x.test/a-640.webp 640w, https://x.test/a_640-1450.webp 1450w";
const imgs = (html: string) => html.match(/<img[^>]*>/g) ?? [];

describe("ProductCard image", () => {
  it("has srcset and sizes when the photo has variants, and keeps src, size and lazy loading", () => {
    const [img] = imgs(
      renderToStaticMarkup(
        <ProductCard
          href="/p/a"
          title="Pot"
          priceLabel="₹100"
          imageUrl="https://x.test/a_640-1450.webp"
          imageSrcSet={SRCSET}
        />,
      ),
    );
    expect(img).toContain(`srcSet="${SRCSET}"`);
    expect(img).toContain('sizes="(min-width: 768px) 240px, 50vw"');
    expect(img).toContain('src="https://x.test/a_640-1450.webp"');
    expect(img).toContain('width="400"');
    expect(img).toContain('height="300"');
    expect(img).toContain('loading="lazy"');
  });
  it("keeps fetchPriority high on a priority card", () => {
    const [img] = imgs(
      renderToStaticMarkup(
        <ProductCard
          href="/p/a"
          title="Pot"
          priceLabel="₹1"
          imageUrl="https://x.test/a.webp"
          imageSrcSet={SRCSET}
          priority
        />,
      ),
    );
    expect(img).toContain('fetchPriority="high"');
    expect(img).not.toContain("loading=");
  });
  it("has no srcset or sizes for an old photo", () => {
    const [img] = imgs(
      renderToStaticMarkup(
        <ProductCard href="/p/a" title="Pot" priceLabel="₹1" imageUrl="https://x.test/a.webp" />,
      ),
    );
    expect(img).not.toContain("srcSet");
    expect(img).not.toContain("sizes");
  });
});

describe("Gallery image", () => {
  it("uses srcset on the main image and the thumbnails only when they have variants", () => {
    const [main, thumbA, thumbB] = imgs(
      renderToStaticMarkup(
        <Gallery
          emptyLabel="none"
          images={[
            { url: "https://x.test/a_640-1450.webp", alt: "A", srcSet: SRCSET },
            { url: "https://x.test/b.webp", alt: "B" },
          ]}
        />,
      ),
    );
    expect(main).toContain(`srcSet="${SRCSET}"`);
    expect(main).toContain('sizes="(min-width: 768px) 560px, 100vw"');
    expect(main).toContain('fetchPriority="high"');
    expect(main).toContain('width="800"');
    expect(thumbA).toContain('sizes="64px"');
    expect(thumbB).not.toContain("srcSet");
  });
});
