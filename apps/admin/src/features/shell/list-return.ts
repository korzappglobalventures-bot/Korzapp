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
  const search = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  useEffect(() => {
    lastSearch.set(listPath, search);
  }, [listPath, search]);
}

/** The search params to return to a list with (its last filters and page), or undefined. */
export function listSearchFor(listPath: string): Record<string, unknown> | undefined {
  return lastSearch.get(listPath);
}
