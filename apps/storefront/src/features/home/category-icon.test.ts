import { describe, expect, it } from "vitest";
import { ShoppingBag } from "@korza/ui";
import { categoryIcon } from "./category-icon";

// The top-level categories on hosted dev. Each must get its own icon, so the home grid is easy to scan.
const NAMES = [
  "Food and snacks",
  "Fashion",
  "Home decor",
  "Kitchen and dining",
  "Furniture",
  "Bedding and home furnishing",
  "Cleaning and household",
  "Puja and festival",
  "Handicrafts",
  "Beauty and personal care",
  "Health and wellness",
  "Stationery and books",
  "Toys and games",
  "Gifts and hampers",
  "Electronics and accessories",
  "Pet supplies",
  "Plants and gardening",
];

const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-");

describe("categoryIcon", () => {
  it("gives every real top-level category an icon of its own", () => {
    const icons = NAMES.map((n) => categoryIcon(slug(n), n));
    expect(icons.some((i) => i === ShoppingBag)).toBe(false);
    expect(new Set(icons).size).toBe(NAMES.length);
  });

  it("reaches the specific word before a broad one", () => {
    expect(categoryIcon("bedding-and-home-furnishing", "Bedding and home furnishing")).not.toBe(
      categoryIcon("furniture", "Furniture"),
    );
  });

  it("falls back to the shopping bag for an unknown category", () => {
    expect(categoryIcon("rider-walk-test", "Rider walk test")).toBe(ShoppingBag);
  });
});
