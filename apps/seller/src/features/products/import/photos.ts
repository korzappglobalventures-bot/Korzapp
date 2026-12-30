import { MAX_PRODUCT_IMAGES } from "../product-image";
import { norm } from "./mapping";

/**
 * Photos chosen together with the sheet are matched to products by FILE NAME. The name (without the ending) is the product code of the sheet,
 * the variant code, or the product name; a number after it says the place of the photo: `P1.jpg` or `P1-1.jpg` is the first (main) photo of P1,
 * `P1-2.jpg` the second. Pure rules, no network. Matching is by the product, never by the variant: in Korza a photo belongs to the product.
 */

/** What the matching needs of a sheet row. */
export interface PhotoRow {
  ref: string;
  /** The code a file name is matched to, when it differs from `ref` (a product code two files share is renamed, but its photo keeps the code). */
  label?: string;
  skuCode: string;
  title: string;
}

export interface PhotoPlan {
  /** Product code of the sheet to its photos, first photo first, at most MAX_PRODUCT_IMAGES. */
  byRef: Map<string, File[]>;
  /** Files whose name is no product of the sheet. */
  unmatched: File[];
  /** Files whose name fits two different products (the seller renames one). */
  ambiguous: File[];
  /** Files beyond the maximum of photos a product can have. */
  tooMany: File[];
  /** Files that are not pictures. */
  notImage: File[];
}

const IMAGE_NAME = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;
export const isImageFile = (f: Pick<File, "name" | "type">): boolean =>
  f.type.startsWith("image/") || IMAGE_NAME.test(f.name);

const baseName = (name: string): string => name.replace(/\.[^.]*$/, "");

/** `P1-2`, `P1_2`, `P1 2`, `P1 (2)`: the code and the place. */
const WITH_PLACE = /^(.*?)[\s._-]*\(?(\d{1,2})\)?$/;

function key(s: string): string {
  return norm(s);
}

/** Matches the files to the products of the sheet. A file that is a code of its own wins over a code plus a place ("P1-2" is a product when a product has that code). */
export function planPhotos(files: File[], rows: PhotoRow[]): PhotoPlan {
  const owners = new Map<string, Set<string>>(); // key -> product codes that use it
  const add = (k: string, ref: string) => {
    if (k === "") return;
    const set = owners.get(k) ?? new Set<string>();
    set.add(ref);
    owners.set(k, set);
  };
  for (const r of rows) {
    add(key(r.label ?? r.ref), r.ref);
    add(key(r.skuCode), r.ref);
    add(key(r.title), r.ref);
  }
  const plan: PhotoPlan = {
    byRef: new Map(),
    unmatched: [],
    ambiguous: [],
    tooMany: [],
    notImage: [],
  };
  const placed = new Map<string, { file: File; place: number }[]>();
  for (const file of files) {
    if (!isImageFile(file)) {
      plan.notImage.push(file);
      continue;
    }
    const base = baseName(file.name).trim();
    let hit = owners.get(key(base));
    let place = 0;
    if (!hit) {
      const m = WITH_PLACE.exec(base);
      if (m && m[1] !== undefined && m[1] !== "") {
        hit = owners.get(key(m[1]));
        place = Number(m[2]);
      }
    }
    if (!hit) {
      plan.unmatched.push(file);
      continue;
    }
    if (hit.size > 1) {
      plan.ambiguous.push(file);
      continue;
    }
    const ref = [...hit][0]!;
    placed.set(ref, [...(placed.get(ref) ?? []), { file, place }]);
  }
  const byName = (a: { file: File; place: number }, b: { file: File; place: number }) =>
    a.place - b.place || a.file.name.localeCompare(b.file.name, undefined, { numeric: true });
  for (const [ref, list] of placed) {
    const sorted = list.sort(byName).map((x) => x.file);
    plan.byRef.set(ref, sorted.slice(0, MAX_PRODUCT_IMAGES));
    plan.tooMany.push(...sorted.slice(MAX_PRODUCT_IMAGES));
  }
  return plan;
}

export const photoCount = (plan: PhotoPlan): number =>
  [...plan.byRef.values()].reduce((n, l) => n + l.length, 0);
