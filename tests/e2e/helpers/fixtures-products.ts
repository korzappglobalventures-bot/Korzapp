import type { MockFixture } from "./mock-backend";
import { SELLER_ID, sellerBase } from "./fixtures-seller";

// Fake, low-entropy answers for the seller PRODUCT screens (see mock-backend.ts: never a real database). Shapes
// follow apps/seller/src/features/products/{schema,detail-schema}.ts.

const ISO = "2026-12-10T10:00:00Z";
const CAT = { id: "00000000-0000-4000-8000-000000000301", name: "Home decor" };
export const PRODUCT_ID = "00000000-0000-4000-8000-000000000201";
export const SKU_ID = "00000000-0000-4000-8000-000000000401";

export const listItem = (n: number, over: Record<string, unknown> = {}) => ({
  product_id: `00000000-0000-4000-8000-00000000020${n}`,
  title: `Test lamp ${n}`,
  status: "published",
  listing_status: "published",
  category: CAT,
  image: null,
  sku_count: 1,
  price_min_paise: 79900,
  price_max_paise: 79900,
  stock_available: 5,
  has_made_to_order: false,
  low_stock: false,
  updated_at: ISO,
  ...over,
});

/** One of each status and card variant (range price, no price, no variants, made to order, low stock). */
export const listItems = [
  listItem(1),
  listItem(2, {
    status: "draft",
    listing_status: null,
    price_min_paise: null,
    price_max_paise: null,
  }),
  listItem(3, {
    status: "in_review",
    listing_status: null,
    price_min_paise: 5000,
    price_max_paise: 9900,
  }),
  listItem(4, { low_stock: true, stock_available: 1 }),
  listItem(5, { status: "paused", has_made_to_order: true, stock_available: 0 }),
  listItem(6, { status: "rejected", listing_status: null, sku_count: 0, stock_available: 0 }),
  listItem(7, { status: "archived", listing_status: null }),
];

export const listCounts = {
  draft: 1,
  in_review: 1,
  published: 2,
  paused: 1,
  rejected: 1,
  archived: 1,
};

export const categories = {
  categories: [
    { id: CAT.id, parent_id: null, name: "Home decor", depth: 1 },
    { id: "00000000-0000-4000-8000-000000000302", parent_id: CAT.id, name: "Lamps", depth: 2 },
  ],
};

export const attributes = {
  attributes: [
    { code: "material", label: "Material", type: "text", enum_values: null, required: true },
    { code: "height_cm", label: "Height in cm", type: "number", enum_values: null, required: true },
    {
      code: "colour",
      label: "Colour",
      type: "enum",
      enum_values: ["Red", "Blue"],
      required: false,
    },
    { code: "handmade", label: "Handmade", type: "bool", enum_values: null, required: false },
  ],
};

export const sku = (over: Record<string, unknown> = {}) => ({
  sku_id: SKU_ID,
  seller_sku: "LAMP-1",
  variant: {},
  stock_type: "ready",
  lead_time_days: null,
  handling_flags: ["fragile"],
  weight_g: 500,
  dims_mm: null,
  mrp_paise: 99900,
  active: true,
  version: 1,
  selling_paise: 79900,
  stock: { on_hand: 5, reserved: 1, available: 4, low_stock_threshold: 2 },
  ...over,
});

export const textField = {
  code: "engraving",
  label: "Engraving",
  type: "text",
  required: false,
  max_len: 30,
  price_delta_paise: 5000,
  options: null,
};
export const choiceField = {
  code: "colour",
  label: "Colour",
  type: "choice",
  required: true,
  max_len: null,
  price_delta_paise: 0,
  options: [
    { value: "red", label: "Red", price_delta_paise: 0 },
    { value: "blue", label: "Blue", price_delta_paise: 2000 },
  ],
};

export const detail = (over: Record<string, unknown> = {}) => ({
  product_id: PRODUCT_ID,
  seller_id: SELLER_ID,
  title: "Test lamp",
  description: "A fake lamp for tests",
  category: CAT,
  hsn_code: "9405",
  origin_country: "IN",
  is_maker_made: true,
  attributes: { material: "Clay", height_cm: 30, handmade: true },
  status: "draft",
  version: 3,
  review_reason: null,
  listing_status: null,
  skus: [sku()],
  images: [
    {
      id: "00000000-0000-4000-8000-000000000501",
      path: "product-media/a/1.webp",
      alt: "Lamp front",
      position: 0,
    },
    {
      id: "00000000-0000-4000-8000-000000000502",
      path: "product-media/a/2.webp",
      alt: null,
      position: 1,
    },
  ],
  customisation_fields: [textField, choiceField],
  can_edit: true,
  can_submit: true,
  missing: [],
  ...over,
});

/** What every product screen needs on top of the seller shell. */
export const productsBase: Record<string, MockFixture> = {
  ...sellerBase,
  list_categories: categories,
  list_category_attributes: attributes,
};

export const listFixtures = (
  items: unknown[] = listItems,
  counts: Record<string, number> = listCounts,
  next: unknown = null,
): Record<string, MockFixture> => ({
  ...productsBase,
  seller_products: { items, next, counts },
});

export const detailFixtures = (
  over: Record<string, unknown> = {},
  extra: Record<string, MockFixture> = {},
): Record<string, MockFixture> => ({
  ...productsBase,
  seller_get_product: detail(over),
  ...extra,
});
