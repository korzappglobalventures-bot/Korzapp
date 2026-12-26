/**
 * api.list_categories returns a flat list ordered by depth, so with groups and sub-categories every group comes first and all
 * the children of all groups follow, mixed. A dropdown needs each group followed by its own children. This puts them in that
 * order and keeps the server's order among brothers and sisters (sort position, then name). Pure, no network.
 */
export interface CategoryNode {
  id: string;
  parent_id: string | null;
}

const MAX_DEPTH = 8;

export function orderAsTree<T extends CategoryNode>(items: readonly T[]): T[] {
  const known = new Set(items.map((i) => i.id));
  const byParent = new Map<string | null, T[]>();
  for (const item of items) {
    // A child whose parent is not in the list (an inactive parent hides its children) is shown at the top level.
    const key = item.parent_id !== null && known.has(item.parent_id) ? item.parent_id : null;
    const list = byParent.get(key);
    if (list) list.push(item);
    else byParent.set(key, [item]);
  }
  const out: T[] = [];
  const seen = new Set<string>();
  const walk = (key: string | null, level: number) => {
    for (const item of byParent.get(key) ?? []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      if (level < MAX_DEPTH) walk(item.id, level + 1);
    }
  };
  walk(null, 0);
  // Never lose a row: anything not reached (a corrupt parent loop) is added at the end in its server order.
  for (const item of items) if (!seen.has(item.id)) out.push(item);
  return out;
}

/** The name a seller reads: the Hindi name staff set when the app is in Hindi and one exists, otherwise the English name. */
export function categoryName(
  category: { name: string; name_hi?: string | null | undefined },
  locale: string,
): string {
  return locale === "hi" && category.name_hi ? category.name_hi : category.name;
}
