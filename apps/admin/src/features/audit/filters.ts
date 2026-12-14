// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as
// ../trust/filters and ../sellers/filters.
import { AUDIT_ACTOR_ROLES, type AuditActorRole } from "./mock";

export const PAGE_SIZE = 5;

export type AuditSearch = {
  actorRole?: AuditActorRole;
  action?: string;
  targetType?: string;
  page?: number;
};

export function parseAuditSearch(search: Record<string, unknown>): AuditSearch {
  const actorRole = AUDIT_ACTOR_ROLES.find((r) => r === search.actorRole);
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
