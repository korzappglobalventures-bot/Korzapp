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
  const { has } = usePermissions(ALL_KEYS);
  const visible = (item: NavEntry): boolean => item.any.length === 0 || item.any.some(has);
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter(visible) })).filter(
    (g) => g.items.length > 0,
  );
}

export interface PermissionState {
  /** True once every asked key has an answer (or a failed check). */
  ready: boolean;
  /** Held, or the check failed (a network blip must not strand someone; the server still refuses). */
  has: (key: string) => boolean;
}

/**
 * Which of these permission keys the staff member holds (UX only), cached with the side nav's answers. Use it to
 * pick a landing tab the person can open, and to skip calls a role would only get "forbidden" for.
 */
export function usePermissions(keys: readonly string[]): PermissionState {
  const results = useQueries({
    queries: keys.map((key) => ({
      queryKey: ["admin-nav-permission", key],
      queryFn: () => holds(key),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });
  const state = new Map(keys.map((key, i) => [key, results[i]]));
  return {
    ready: results.every((r) => r.isSuccess || r.isError),
    has: (key) => {
      const r = state.get(key);
      return r?.isError === true || r?.data === true;
    },
  };
}

/** The nav entry for a path ("/finance"), so a screen can ask whether this person may open it. */
export function navEntryFor(to: string): NavEntry | undefined {
  return NAV_GROUPS.flatMap((g) => g.items).find((i) => i.to === to);
}

/** Whether the person may open these desks (by path), with the side nav's own rule. */
export function useCanOpen(): PermissionState & { canOpen: (to: string) => boolean } {
  const perms = usePermissions(ALL_KEYS);
  return {
    ...perms,
    canOpen: (to) => {
      const entry = navEntryFor(to);
      return entry ? entry.any.length === 0 || entry.any.some(perms.has) : false;
    },
  };
}
