import { createProduct, saveSku, setPrice, setStock } from "../api";
import type { ProductDetail } from "../detail-schema";
import { mapProductError, type ProductErrorKey } from "../errors";
import { groupProducts, isValid, type ImportRow } from "./model";

/** Problems that belong to the product, not to one variant row. */
const PRODUCT_LEVEL =
  /^(title|category|description|hsn|origin|maker|ref|productMismatch|attribute)/;
const productProblems = (r: ImportRow) => r.errors.filter((e) => PRODUCT_LEVEL.test(e.code));

export type RowOutcome =
  | { line: number; status: "imported"; productId: string }
  | { line: number; status: "skipped"; reason: "invalid" | "product" }
  | { line: number; status: "failed"; error: ProductErrorKey };

export interface ImportSummary {
  outcomes: RowOutcome[];
  products: number;
  imported: number;
  skipped: number;
  failed: number;
  cancelled: boolean;
}

/**
 * Creates the products and variants of the valid rows through the SAME RPCs the product screens use (create, save variant, price, stock), so every
 * server rule applies as usual: seller ownership, category and attribute checks, duplicate variant codes. Products land as DRAFTS: photos are added
 * and the product is sent for review the normal way, so moderation is not bypassed. A failing row is reported and the next one still runs.
 */
export async function runImport(args: {
  rows: ImportRow[];
  sellerId: string;
  importId: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}): Promise<ImportSummary> {
  const groups = groupProducts(args.rows);
  const total = args.rows.length;
  const outcomes: RowOutcome[] = [];
  let done = 0;
  let products = 0;
  let cancelled = false;
  const tick = () => args.onProgress?.(++done, total);

  for (const g of groups) {
    const head = g.rows.find((r) => productProblems(r).length === 0);
    if (!head) {
      for (const r of g.rows) {
        outcomes.push({
          line: r.line,
          status: "skipped",
          reason: isValid(r) ? "product" : "invalid",
        });
        tick();
      }
      continue;
    }
    let product: ProductDetail | null = null;
    for (const r of g.rows) {
      if (args.signal?.aborted) {
        cancelled = true;
        break;
      }
      if (!isValid(r)) {
        outcomes.push({ line: r.line, status: "skipped", reason: "invalid" });
        tick();
        continue;
      }
      try {
        if (!product) {
          product = await createProduct({
            sellerId: args.sellerId,
            fields: {
              title: head.title,
              description: head.description,
              category_id: head.categoryId!,
              ...(head.brandId ? { brand_id: head.brandId } : {}),
              hsn_code: head.hsn,
              is_maker_made: head.maker,
              origin_country: head.origin,
              attributes: head.attributes,
            },
            idempotencyKey: `${args.importId}-p-${g.ref}`,
          });
          products++;
        }
        const withSku = await saveSku({
          productId: product.product_id,
          skuId: null,
          expectedVersion: null,
          sku: {
            seller_sku: r.skuCode,
            stock_type: r.stockType,
            mrp_paise: r.mrpPaise,
            lead_time_days: r.stockType === "made_to_order" ? r.leadDays : null,
            ...(r.barcode ? { barcode: r.barcode } : {}),
            active: true,
          },
          idempotencyKey: `${args.importId}-s-${g.ref}-${r.skuCode}`,
        });
        const sku = withSku.skus.find(
          (s) => s.seller_sku.toLowerCase() === r.skuCode.toLowerCase(),
        );
        if (!sku) throw new Error("not_found");
        const afterPrice = await setPrice({
          skuId: sku.sku_id,
          sellingPaise: r.sellingPaise!,
          mrpPaise: r.mrpPaise!,
          idempotencyKey: `${args.importId}-r-${sku.sku_id}`,
        });
        // The server refuses any stock for a made-to-order variant (seller_set_stock: no_stock_for_made_to_order), and the sheet check only lets 0 through,
        // so there is nothing to record for it.
        product =
          r.stockType === "made_to_order"
            ? afterPrice
            : await setStock({
                skuId: sku.sku_id,
                onHand: r.stockQty!,
                threshold: null,
                idempotencyKey: `${args.importId}-k-${sku.sku_id}`,
              });
        outcomes.push({ line: r.line, status: "imported", productId: product.product_id });
      } catch (e) {
        outcomes.push({ line: r.line, status: "failed", error: mapProductError(e) });
      }
      tick();
    }
    if (cancelled) break;
  }
  const count = (s: RowOutcome["status"]) => outcomes.filter((o) => o.status === s).length;
  return {
    outcomes,
    products,
    imported: count("imported"),
    skipped: count("skipped"),
    failed: count("failed"),
    cancelled,
  };
}
