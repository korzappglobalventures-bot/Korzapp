import { expect, type Page, type Request } from "@playwright/test";
import { randomBytes } from "node:crypto";

// Shared by seller-bulk-import.spec.ts and seller-bulk-import-speed.spec.ts. Everything here uses only what a signed-in seller may do:
// the seller app's own screens, plus the same api.* RPCs and Storage calls the app makes, sent with the seller's own session token.
// The Supabase address and public key are read from the app's own requests, never from an env file.

/** The seller app to test. Default is the usual dev port; set E2E_SELLER_URL when another checkout owns 5174. */
export const SELLER_URL = process.env["E2E_SELLER_URL"] ?? "http://localhost:5174";
export const OTP = "123456";
export const SELLER_A_PHONE = process.env["E2E_SELLER_PHONE"] ?? "9999900001"; // Rangoli Home Studio (dev seed)
export const SELLER_B_PHONE = process.env["E2E_SELLER_B_PHONE"] ?? "9999900002"; // Annapurna Pantry (dev seed)

/** One prefix per run: every title this run creates starts with it, and cleanup finds the products by it. */
export const newPrefix = () => `E2E-BULK-${randomBytes(4).toString("hex")}`;

export const HEADER =
  "product_ref,title,category,description,hsn_code,origin_country,made_by_me,sku_code,stock_type,lead_time_days,mrp,selling_price,stock_qty";

export interface SheetRow {
  ref: string;
  title: string;
  category: string;
  description?: string;
  hsn?: string;
  sku: string;
  stockType?: string;
  lead?: string;
  mrp?: string;
  selling?: string;
  qty?: string;
}

const field = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function sheet(rows: SheetRow[], header = HEADER): string {
  const lines = rows.map((r) =>
    [
      r.ref,
      r.title,
      r.category,
      r.description ?? "",
      r.hsn ?? "6912",
      "IN",
      "yes",
      r.sku,
      r.stockType ?? "ready",
      r.lead ?? "",
      r.mrp ?? "1000",
      r.selling ?? "799",
      r.qty ?? "0",
    ]
      .map(field)
      .join(","),
  );
  return [header, ...lines].join("\r\n");
}

export async function signInSeller(page: Page, phone: string): Promise<void> {
  await page.goto(`${SELLER_URL}/login`, { waitUntil: "networkidle" });
  const phoneField = page.getByLabel("Mobile number");
  await expect(async () => {
    await phoneField.fill(phone);
    await expect(phoneField).toHaveValue(phone, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("6-digit code").fill(OTP);
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
}

export interface ListedProduct {
  product_id: string;
  title: string;
  status: string;
  sku_count: number;
  price_min_paise: number | null;
  price_max_paise: number | null;
  stock_available: number;
}

/** Calls the same RPCs as the seller app, with the page's own session. */
export class SellerApi {
  private base = "";
  private apikey = "";

  constructor(private readonly page: Page) {
    page.on("request", (req: Request) => {
      const url = req.url();
      const at = url.indexOf("/rest/v1/rpc/");
      const key = req.headers()["apikey"];
      if (at > 0 && key && !this.base) {
        this.base = url.slice(0, at);
        this.apikey = key;
      }
    });
  }

  private async token(): Promise<string> {
    const raw = await this.page.evaluate(() => {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (/^sb-.*-auth-token$/.test(k)) return localStorage.getItem(k);
      }
      return null;
    });
    if (!raw) throw new Error("no session in the page");
    const s = JSON.parse(raw) as {
      access_token?: string;
      currentSession?: { access_token: string };
    };
    const token = s.access_token ?? s.currentSession?.access_token;
    if (!token) throw new Error("no access token in the page");
    return token;
  }

  /** Waits until the app has made one request, so the address and key are known. */
  async ready(): Promise<void> {
    await expect.poll(() => this.base, { timeout: 30_000 }).not.toBe("");
  }

  async rpc<T = unknown>(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<{ ok: boolean; status: number; data: T; error: string | null }> {
    await this.ready();
    const res = await this.page.request.post(`${this.base}/rest/v1/rpc/${name}`, {
      headers: {
        apikey: this.apikey,
        authorization: `Bearer ${await this.token()}`,
        "content-type": "application/json",
        "content-profile": "api",
        "accept-profile": "api",
      },
      data: args,
    });
    const text = await res.text();
    const body = text ? (JSON.parse(text) as unknown) : null;
    const error = res.ok() ? null : String((body as { message?: string } | null)?.message ?? text);
    return { ok: res.ok(), status: res.status(), data: body as T, error };
  }

  async removeFiles(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await this.ready();
    await this.page.request.delete(`${this.base}/storage/v1/object/product-media`, {
      headers: {
        apikey: this.apikey,
        authorization: `Bearer ${await this.token()}`,
        "content-type": "application/json",
      },
      data: { prefixes: paths },
    });
  }

  /** Every product of the seller whose title starts with `prefix` (all pages). */
  async listByPrefix(prefix: string): Promise<ListedProduct[]> {
    const out: ListedProduct[] = [];
    let after: unknown = null;
    for (let guard = 0; guard < 100; guard++) {
      const r: { data: { items: ListedProduct[]; next: unknown } | null; error: string | null } =
        await this.rpc("seller_products", { p_query: prefix, p_limit: 25, p_after: after });
      if (r.error || !r.data) throw new Error(`seller_products: ${r.error}`);
      out.push(...r.data.items.filter((i) => i.title.startsWith(prefix)));
      if (!r.data.next) break;
      after = r.data.next;
    }
    return out;
  }

  /**
   * Removes every product this run created. A draft that never had stock is deleted for good (seller_delete_product, then its photo files). A draft
   * whose variants ever had stock cannot be deleted (has_stock_history, migration 0081): it is archived, and reported in `archived`.
   */
  async cleanup(prefix: string): Promise<{ deleted: number; archived: string[]; stuck: string[] }> {
    const result = { deleted: 0, archived: [] as string[], stuck: [] as string[] };
    for (const p of await this.listByPrefix(prefix)) {
      const got = await this.rpc<{ version: number }>("seller_get_product", {
        p_product_id: p.product_id,
      });
      if (got.error) {
        result.stuck.push(`${p.product_id} ${p.title}: ${got.error}`);
        continue;
      }
      const version = got.data.version;
      const del = await this.rpc<{ image_paths?: string[] }>("seller_delete_product", {
        p_product_id: p.product_id,
        p_expected_version: version,
        p_idempotency_key: `cleanup-del-${p.product_id}`,
      });
      if (!del.error) {
        await this.removeFiles(del.data.image_paths ?? []);
        result.deleted++;
        continue;
      }
      if (del.error === "has_stock_history" && p.status === "draft") {
        const arch = await this.rpc("seller_change_product_status", {
          p_product_id: p.product_id,
          p_action: "archive",
          p_expected_version: version,
          p_idempotency_key: `cleanup-arch-${p.product_id}`,
        });
        if (!arch.error) {
          result.archived.push(`${p.product_id} ${p.title}`);
          continue;
        }
        result.stuck.push(`${p.product_id} ${p.title}: archive ${arch.error}`);
        continue;
      }
      result.stuck.push(`${p.product_id} ${p.title} (${p.status}): ${del.error}`);
    }
    return result;
  }

  /**
   * A category whose products need no extra details, so a bare sheet row (the base columns only) is importable. Since the category tree and its
   * attributes (2026-12-26) the first category asks for required details (net quantity, shelf life, diet ...), so the first one is no longer
   * a safe choice. The name must be unique (the importer refuses a name two categories share).
   */
  async plainCategoryName(): Promise<string> {
    const r = await this.rpc<{ categories: { id: string; name: string }[] }>("list_categories");
    if (r.error || !r.data.categories[0]) throw new Error(`list_categories: ${r.error}`);
    const norm = (n: string) => n.trim().toLowerCase().replace(/\s+/g, " ");
    const seen = new Map<string, number>();
    for (const c of r.data.categories) seen.set(norm(c.name), (seen.get(norm(c.name)) ?? 0) + 1);
    for (const c of r.data.categories) {
      if (seen.get(norm(c.name)) !== 1) continue;
      const at = await this.rpc<{ attributes: { required: boolean }[] }>(
        "list_category_attributes",
        {
          p_category_id: c.id,
        },
      );
      if (!at.error && !at.data.attributes.some((x) => x.required)) return c.name;
    }
    throw new Error("no category without required details on this database");
  }
}

/** Counts the seller write RPCs the page sends, by name. */
export function countRpcCalls(page: Page): { byName: Map<string, number>; total: () => number } {
  const byName = new Map<string, number>();
  page.on("request", (req) => {
    const m = /\/rest\/v1\/rpc\/(seller_[a-z_]+)/.exec(req.url());
    if (m && req.method() === "POST") byName.set(m[1]!, (byName.get(m[1]!) ?? 0) + 1);
  });
  return { byName, total: () => [...byName.values()].reduce((a, b) => a + b, 0) };
}

/** A real 1x1 PNG, made in code. The app turns it into a tiny WebP before upload. */
export function tinyPng(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
}
