import { useQueries } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { NAV_GROUPS, type NavEntry, type NavGroup } from "./nav-config";

const ALL_KEYS = [...new Set(NAV_GROUPS.flatMap((g) => g.items.flatMap((i) => i.any)))];

/** UX only: asks the server whether this person holds one key. The server still authorises every call. */
async function holds(key: string): Promise<boolean> {
  const { data, error } = await supabase.schema("api").rpc("holds_permission", { p_key: key });
  if (error) throw new Error("permission_check_failed");
  return data === true;
}

/**
 * The sidebar groups this staff member may see: an item shows when they hold ANY of its keys, and
 * a group with no visible item is dropped. Items that need no key show at once; the rest wait for
 * the answer so they never flash and vanish. A failed check shows the item (a network blip must
 * not strand someone; the desk itself still refuses without the permission).
 */
export function useNavGroups(): NavGroup[] {
  const results = useQueries({
    queries: ALL_KEYS.map((key) => ({
      queryKey: ["admin-nav-permission", key],
      queryFn: () => holds(key),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });
  const state = new Map(ALL_KEYS.map((key, i) => [key, results[i]]));
  const visible = (item: NavEntry): boolean => {
    if (item.any.length === 0) return true;
    return item.any.some((key) => {
      const r = state.get(key);
      return r?.isError === true || r?.data === true;
    });
  };
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter(visible) })).filter(
    (g) => g.items.length > 0,
  );
}
