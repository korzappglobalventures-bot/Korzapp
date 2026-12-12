import { afterEach, describe, expect, it } from "vitest";
import {
  absoluteUrl,
  breadcrumbJsonLd,
  pageAlternates,
  safeJsonLd,
  siteJsonLd,
  siteUrl,
  socialMeta,
  sitemapAlternates,
} from "./seo";

const original = process.env["SITE_URL"];
afterEach(() => {
  if (original === undefined) delete process.env["SITE_URL"];
  else process.env["SITE_URL"] = original;
});

describe("siteUrl", () => {
  it("defaults to the dev origin and strips trailing slashes", () => {
    delete process.env["SITE_URL"];
    expect(siteUrl()).toBe("http://localhost:3100");
    process.env["SITE_URL"] = "https://shop.example.test//";
    expect(siteUrl()).toBe("https://shop.example.test");
    expect(absoluteUrl("/p/a")).toBe("https://shop.example.test/p/a");
  });
});

describe("pageAlternates", () => {
  it("keeps English unprefixed and Hindi under /hi", () => {
    expect(pageAlternates("en", "/terms")).toEqual({
      canonical: "/terms",
      languages: { en: "/terms", hi: "/hi/terms", "x-default": "/terms" },
    });
    expect(pageAlternates("hi", "/")).toEqual({
      canonical: "/hi",
      languages: { en: "/", hi: "/hi", "x-default": "/" },
    });
  });
  it("carries a query such as ?page=2 in every URL", () => {
    expect(pageAlternates("hi", "/c/a?page=2").languages["en"]).toBe("/c/a?page=2");
  });
  it("gives absolute URLs for the sitemap", () => {
    process.env["SITE_URL"] = "https://shop.example.test";
    expect(sitemapAlternates("/about").languages["hi"]).toBe("https://shop.example.test/hi/about");
  });
});

describe("json-ld", () => {
  it("escapes characters that could close the script tag", () => {
    const out = safeJsonLd({ a: "</script><b>\u2028" });
    expect(out).not.toContain("<");
    expect(out).not.toContain("\u2028");
  });
  it("numbers breadcrumbs from 1 and uses absolute item URLs", () => {
    process.env["SITE_URL"] = "https://shop.example.test";
    const data = JSON.parse(
      breadcrumbJsonLd([
        { name: "Home", path: "/" },
        { name: "Cat", path: "/c/cat" },
      ]),
    );
    expect(data.itemListElement[1]).toMatchObject({
      position: 2,
      name: "Cat",
      item: "https://shop.example.test/c/cat",
    });
  });
  it("describes the organization and a search action", () => {
    process.env["SITE_URL"] = "https://shop.example.test";
    const data = JSON.parse(siteJsonLd({ name: "Korza", description: "d", locale: "hi" }));
    const types = data["@graph"].map((n: { "@type": string }) => n["@type"]);
    expect(types).toEqual(["Organization", "WebSite"]);
    expect(data["@graph"][1].potentialAction.target.urlTemplate).toBe(
      "https://shop.example.test/hi/search?q={search_term_string}",
    );
  });
});

describe("socialMeta", () => {
  it("falls back to the brand icon and a small card", () => {
    const m = socialMeta("en", { title: "T", description: "D" });
    expect(m.openGraph.images[0]?.url).toBe("/pwa-512x512.png");
    expect(m.twitter.card).toBe("summary");
    expect(m.openGraph.locale).toBe("en_IN");
    expect(m.openGraph.alternateLocale).toEqual(["hi_IN"]);
  });
  it("uses the given images with a large card", () => {
    const m = socialMeta("hi", {
      title: "T",
      description: "D",
      images: [{ url: "https://img.example.test/a.jpg", alt: "a" }],
    });
    expect(m.twitter.card).toBe("summary_large_image");
    expect(m.twitter.images).toEqual(["https://img.example.test/a.jpg"]);
  });
});
