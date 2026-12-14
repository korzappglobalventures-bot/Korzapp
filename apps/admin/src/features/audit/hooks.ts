import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "use-intl";
import { fetchAuditLog, fetchAuditLogFilters } from "./api";
import { offsetForPage, PAGE_SIZE, type AuditSearch } from "./filters";

export function useAuditLog(search: AuditSearch) {
  const offset = offsetForPage(search.page);
  return useQuery({
    queryKey: [
      "admin-audit-log",
      search.actorRole ?? null,
      search.action ?? null,
      search.targetType ?? null,
      offset,
    ],
    queryFn: () =>
      fetchAuditLog({
        actorRole: search.actorRole,
        action: search.action,
        targetType: search.targetType,
        limit: PAGE_SIZE,
        offset,
      }),
    placeholderData: keepPreviousData,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });
}

/** The filter dropdown options change rarely, so cache them for a while instead of refetching on
 * every page/filter change. */
export function useAuditLogFilters() {
  return useQuery({
    queryKey: ["admin-audit-log-filters"],
    queryFn: fetchAuditLogFilters,
    staleTime: 5 * 60_000,
    retry: (count, err) => err.message !== "forbidden" && count < 1,
  });
}

/** Translated actor-role label; unknown roles (e.g. a raw JWT role claim like "authenticated")
 * fall back to the raw value, never a crash. */
export function useAuditActorRoleLabel() {
  const t = useTranslations("adminAudit");
  return (role: string) => {
    const key = `actorRole.${role}`;
    return t.has(key as never) ? t(key as never) : role;
  };
}
