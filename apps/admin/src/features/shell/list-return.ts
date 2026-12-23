import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";

/**
 * Detail sheets and pages keep the list's filters and page when closed (wave 1 T8). The list remembers the
 * search it was last shown with; the detail's close or back link returns to it. In-memory only: a reload of a
 * list keeps its filters through the URL itself.
 */
const lastSearch = new Map<string, Record<string, unknown>>();

/** Call in a list view: records the current search params under the list's path. */
export function useRememberListSearch(listPath: string): void {
  // Read pathname and search together: the router moves `location` to a detail URL while the list is still
  // mounted, and that detail's (empty) search must not overwrite the list's last filters.
  const search = useRouterState({
    select: (s) =>
      s.location.pathname === listPath ? (s.location.search as Record<string, unknown>) : null,
  });
  useEffect(() => {
    if (search) lastSearch.set(listPath, search);
  }, [listPath, search]);
}

/** The search params to return to a list with (its last filters and page), or undefined. */
export function listSearchFor(listPath: string): Record<string, unknown> | undefined {
  return lastSearch.get(listPath);
}
