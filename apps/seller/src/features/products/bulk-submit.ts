import { fetchProduct, submitProduct } from "./api";

export type BulkResult = "sent" | "blocked" | "skipped" | "failed";

export interface BulkItem {
  id: string;
  title: string;
  result: BulkResult;
  /** What is still missing, as the server names it (`image`, `attribute:<code>`, `price:<sku>` ...). Only for `blocked`. */
  missing: string[];
  error?: string | undefined;
}

export interface BulkSummary {
  items: BulkItem[];
  sent: number;
  blocked: number;
  skipped: number;
  failed: number;
}

/**
 * Sends many products for review with the SAME rule as the button on one product: each is read fresh, and only a draft or rejected product the
 * server says can be submitted is sent (`can_submit`); the others are reported with what is missing, never forced. One after the other, so a slow
 * or failing product never stops the rest. The key makes a repeat of the same version harmless.
 */
export async function submitMany(
  ids: string[],
  opts: {
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
    read?: typeof fetchProduct;
    submit?: typeof submitProduct;
  } = {},
): Promise<BulkSummary> {
  const read = opts.read ?? fetchProduct;
  const submit = opts.submit ?? submitProduct;
  const unique = [...new Set(ids)];
  const items: BulkItem[] = [];
  const titles = new Map<string, string>();
  for (const id of unique) {
    if (opts.signal?.aborted) break;
    try {
      const p = await read(id);
      titles.set(id, p.title);
      if (p.status !== "draft" && p.status !== "rejected") {
        items.push({ id, title: p.title, result: "skipped", missing: [] });
      } else if (!p.can_submit) {
        items.push({ id, title: p.title, result: "blocked", missing: p.missing });
      } else {
        await submit({
          productId: id,
          expectedVersion: p.version,
          idempotencyKey: `bulk-submit-${id}-${p.version}`,
        });
        items.push({ id, title: p.title, result: "sent", missing: [] });
      }
    } catch (e) {
      items.push({
        id,
        title: titles.get(id) ?? id,
        result: "failed",
        missing: [],
        error: e instanceof Error ? e.message : "unknown",
      });
    }
    opts.onProgress?.(items.length, unique.length);
  }
  const n = (r: BulkResult) => items.filter((i) => i.result === r).length;
  return {
    items,
    sent: n("sent"),
    blocked: n("blocked"),
    skipped: n("skipped"),
    failed: n("failed"),
  };
}
