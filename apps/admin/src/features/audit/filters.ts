// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as
// ../trust/filters and ../sellers/filters. actorRole/action/targetType are plain strings, not a
// fixed union: the real options come from api.audit_log_filters() (DBSCHEMA C-108), since
// audit.audit_log.actor_role has no check constraint.

export const PAGE_SIZE = 5;

export type AuditSearch = {
  actorRole?: string;
  action?: string;
  targetType?: string;
  page?: number;
};

export function parseAuditSearch(search: Record<string, unknown>): AuditSearch {
  const actorRole = typeof search.actorRole === "string" ? search.actorRole : undefined;
  const action = typeof search.action === "string" ? search.action : undefined;
  const targetType = typeof search.targetType === "string" ? search.targetType : undefined;
  const page = Number(search.page);
  return {
    ...(actorRole ? { actorRole } : {}),
    ...(action ? { action } : {}),
    ...(targetType ? { targetType } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
