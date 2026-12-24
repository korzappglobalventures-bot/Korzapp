import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Breadcrumb } from "./breadcrumb";
import { EmptyState } from "./empty-state";
import { Gallery } from "./gallery";
import { PaginationNav } from "./pagination-nav";
import { PriceBlock } from "./price-block";
import { ProductCard } from "./product-card";
import { ProductGrid, ProductGridItem } from "./product-grid";
import { ProductGridSkeleton } from "./product-card-skeleton";
import { SellerBlock } from "./seller-block";
import { VerifiedMakerBadge } from "./verified-maker-badge";
import { StockBadge } from "./stock-badge";
import { Skeleton } from "../ui/skeleton";

describe("ProductCard rating", () => {
  it("shows stars, the number and the count, with ONE accessible name that says it in words", () => {
    const out = renderToStaticMarkup(
      <ProductCard
        href="/p/1"
        title="Clay pot"
        priceLabel="₹199"
        imageUrl="/a.jpg"
        rating={{ average: "4.3", count: "12", label: "4.3 out of 5 stars, 12 reviews" }}
      />,
    );
    expect(out).toContain('role="img"');
    expect(out).toContain('aria-label="4.3 out of 5 stars, 12 reviews"');
    expect(out).toContain("4.3");
    expect(out).toContain("(12)");
    // the glyph and numbers are hidden from assistive technology so the name is read once
    expect(out.match(/aria-hidden="true"/g)?.length).toBe(3);
  });
  it("shows nothing at all without a rating (never '0 stars')", () => {
    const out = renderToStaticMarkup(
      <ProductCard href="/p/1" title="Clay pot" priceLabel="₹199" />,
    );
    expect(out).not.toContain("★");
    expect(out).not.toContain('role="img"');
  });
});

describe("ProductCard Verified Maker mark", () => {
  it("shows the mark as text (not colour alone) only when a label is given", () => {
    const withMark = renderToStaticMarkup(
      <ProductCard
        href="/p/1"
        title="Clay pot"
        priceLabel="₹199"
        verifiedMakerLabel="Verified Maker"
      />,
    );
    expect(withMark).toContain("Verified Maker");
    const without = renderToStaticMarkup(
      <ProductCard href="/p/1" title="Clay pot" priceLabel="₹199" />,
    );
    expect(without).not.toContain("Verified Maker");
    expect(without).not.toContain("<svg");
  });
});

describe("ProductCard", () => {
  it("is one link with lazy image, title and price", () => {
    const out = renderToStaticMarkup(
      <ProductCard
        href="/p/1"
        title="Clay pot"
        priceLabel="₹199"
        imageUrl="/a.jpg"
        imageAlt="Pot"
      />,
    );
    expect(out.match(/<a /g)).toHaveLength(1);
    expect(out).toContain('href="/p/1"');
    expect(out).toContain('loading="lazy"');
    expect(out).toContain('decoding="async"');
    expect(out).toContain('alt="Pot"');
    expect(out).toContain("tabular-nums");
    expect(out).toContain("line-clamp-2");
  });
  it("loads an above-the-fold card eagerly with high priority, never lazily (LCP)", () => {
    const out = renderToStaticMarkup(
      <ProductCard href="/p/1" title="T" priceLabel="₹1" imageUrl="/a.jpg" priority />,
    );
    expect(out).toContain('fetchPriority="high"');
    expect(out).not.toContain('loading="lazy"');
    expect(out).toContain('width="400"');
    expect(out).toContain('height="400"');
  });
  it("shows a placeholder and no img without an image", () => {
    const out = renderToStaticMarkup(
      <ProductCard href="/p/1" title="Clay pot" priceLabel="₹199" imageUrl={null} />,
    );
    expect(out).not.toContain("<img");
    expect(out).toContain("image-placeholder");
  });
  it("renders the out-of-stock text", () => {
    const out = renderToStaticMarkup(
      <ProductCard
        href="/p/1"
        title="T"
        priceLabel="₹1"
        stockLabel="Out of stock"
        stockTone="muted"
      />,
    );
    expect(out).toContain("Out of stock");
  });
});

describe("Gallery image priority", () => {
  it("marks the main image as the high-priority one and keeps thumbnails lazy", () => {
    const out = renderToStaticMarkup(
      <Gallery
        images={[
          { url: "/a.jpg", alt: "A" },
          { url: "/b.jpg", alt: "B" },
        ]}
        emptyLabel="none"
      />,
    );
    // React 19 also hoists a preload link for a high-priority image, so count only <img> tags.
    const imgs = out.match(/<img[^>]*>/g) ?? [];
    expect(imgs.filter((i) => i.includes('fetchPriority="high"'))).toHaveLength(1);
    expect(imgs.filter((i) => i.includes('loading="lazy"'))).toHaveLength(2);
  });
});

describe("ProductGrid", () => {
  it("renders a list with responsive columns", () => {
    const out = renderToStaticMarkup(
      <ProductGrid>
        <ProductGridItem>x</ProductGridItem>
      </ProductGrid>,
    );
    expect(out).toContain('<ul role="list"');
    expect(out).toContain("grid-cols-2");
    expect(out).toContain("xl:grid-cols-5");
    expect(out).toContain("<li");
  });
});

describe("PriceBlock", () => {
  it("shows MRP struck through only when given, never a percentage", () => {
    const withMrp = renderToStaticMarkup(
      <PriceBlock priceLabel="₹80" mrpLabel="₹100" fromLabel="From" taxNote="Incl. GST" />,
    );
    expect(withMrp).toContain("<s ");
    expect(withMrp).toContain("From");
    expect(withMrp).toContain("Incl. GST");
    expect(withMrp).not.toContain("%");
    const without = renderToStaticMarkup(<PriceBlock priceLabel="₹80" />);
    expect(without).not.toContain("<s ");
  });
  it("names the struck price with the prefix, and strikes only the number", () => {
    const out = renderToStaticMarkup(
      <PriceBlock priceLabel="₹699" mrpLabel="₹799" mrpPrefix="MRP" />,
    );
    expect(out).toMatch(/MRP <s[^>]*>₹799<\/s>/);
  });
});

describe("StockBadge", () => {
  it("always carries the label and a token class", () => {
    const out = renderToStaticMarkup(<StockBadge label="Only 2 left" tone="warn" />);
    expect(out).toContain("Only 2 left");
    expect(out).toContain("bg-warning/10 text-warning");
  });
});

describe("SellerBlock", () => {
  it("renders name and a definition list", () => {
    const out = renderToStaticMarkup(
      <SellerBlock
        heading="Sold by"
        name="Asha Crafts"
        details={[{ label: "GSTIN", value: "22AAAAA0000A1Z5" }]}
      />,
    );
    expect(out).toContain("Asha Crafts");
    expect(out).toContain("<dl");
    expect(out).toContain("<dt");
    expect(out).toContain("22AAAAA0000A1Z5");
  });
});

describe("SellerBlock shop link and badge", () => {
  it("links the name to the shop and shows the badge only when given", () => {
    const withBoth = renderToStaticMarkup(
      <SellerBlock
        heading="Sold by"
        name="Asha Crafts"
        details={[]}
        href="/shop/asha-crafts"
        badge={<VerifiedMakerBadge label="Verified Maker" />}
      />,
    );
    expect(withBoth).toContain('<a href="/shop/asha-crafts"');
    expect(withBoth).toContain(">Asha Crafts</a>");
    expect(withBoth).toContain("Verified Maker");
    const plain = renderToStaticMarkup(
      <SellerBlock heading="Sold by" name="Asha Crafts" details={[]} />,
    );
    expect(plain).not.toContain("<a ");
    expect(plain).not.toContain("Verified Maker");
  });
});

describe("EmptyState", () => {
  it("defaults to role=status and supports alert", () => {
    expect(renderToStaticMarkup(<EmptyState title="Nothing" hint="Try later" />)).toContain(
      'role="status"',
    );
    expect(renderToStaticMarkup(<EmptyState title="Failed" role="alert" />)).toContain(
      'role="alert"',
    );
  });
});

describe("Skeleton", () => {
  it("is aria-hidden and honours reduced motion", () => {
    const out = renderToStaticMarkup(<Skeleton className="h-4" />);
    expect(out).toContain('aria-hidden="true"');
    expect(out).toContain("motion-reduce:animate-none");
  });
  it("grid skeleton renders count items", () => {
    expect(renderToStaticMarkup(<ProductGridSkeleton count={3} />).match(/<li/g)).toHaveLength(3);
  });
});

describe("Gallery", () => {
  it("shows the empty label with no images", () => {
    const out = renderToStaticMarkup(<Gallery images={[]} emptyLabel="No photos" />);
    expect(out).toContain("No photos");
    expect(out).not.toContain("<img");
  });
  it("renders main image and thumbnail links", () => {
    const out = renderToStaticMarkup(
      <Gallery
        images={[
          { url: "/1.jpg", alt: "One" },
          { url: "/2.jpg", alt: "Two" },
        ]}
        emptyLabel="x"
      />,
    );
    expect(out).toContain('href="/1.jpg"');
    expect(out).toContain('href="/2.jpg"');
  });
});

describe("Breadcrumb", () => {
  it("marks the last item as the current page", () => {
    const out = renderToStaticMarkup(
      <Breadcrumb label="Breadcrumb" items={[{ label: "Home", href: "/" }, { label: "Pots" }]} />,
    );
    expect(out).toContain('<nav aria-label="Breadcrumb"');
    expect(out).toContain("<ol");
    expect(out).toMatch(/aria-current="page"[^>]*>Pots/);
    expect(out).toContain('href="/"');
  });
});

describe("PaginationNav", () => {
  it("renders only the supplied sides", () => {
    const out = renderToStaticMarkup(
      <PaginationNav label="Pages" next={{ href: "?c=2", label: "Next" }} />,
    );
    expect(out).toContain("Next");
    expect(out).not.toContain("Previous");
    expect(out.match(/<a /g)).toHaveLength(1);
  });
  it("renders nothing when neither side exists", () => {
    expect(renderToStaticMarkup(<PaginationNav label="Pages" />)).toBe("");
  });
  it("keeps the status in a centre column of three, even with one side missing", () => {
    const out = renderToStaticMarkup(
      <PaginationNav label="Pages" status="1 to 10 of 23" next={{ href: "?p=2", label: "Next" }} />,
    );
    expect(out).toContain("grid-cols-[1fr_auto_1fr]");
    expect(out).toMatch(/<span><\/span><span class="text-center[^"]*">1 to 10 of 23<\/span><a /);
  });
});
