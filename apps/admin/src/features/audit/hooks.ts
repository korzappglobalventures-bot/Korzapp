import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { humaniseCode } from "@korza/ui";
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
 * fall back to plain words ("Authenticated"), never the raw code and never a crash. */
export function useAuditActorRoleLabel() {
  const t = useTranslations("adminAudit");
  return (role: string) => {
    const key = `actorRole.${role}`;
    return t.has(key as never) ? t(key as never) : humaniseCode(role);
  };
}

const ACRONYMS = new Set(["kyc", "cms", "hsn", "cod", "faq", "gst", "sla", "otp", "pan"]);

/** One code segment in words, keeping known acronyms in capitals ("kyc" -> "KYC", "seller_document" -> "Seller document"). */
function words(segment: string): string {
  const w = humaniseCode(segment);
  return w
    .split(" ")
    .map((x) => (ACRONYMS.has(x.toLowerCase()) ? x.toUpperCase() : x))
    .join(" ");
}

/**
 * An audit action code in plain words (admin-platform-5): "seller.approve" -> "Seller · approve",
 * "identity.staff.grant" -> "Identity · staff · grant". The exact code stays in the detail sheet.
 */
export function auditActionLabel(code: string): string {
  const parts = code.split(".").filter(Boolean);
  if (parts.length === 0) return "";
  return parts.map((p, i) => (i === 0 ? words(p) : words(p).toLowerCase())).join(" · ");
}

/** A target type in words: the table part of "parties.seller_document" -> "Seller document". */
export function auditTargetTypeLabel(code: string): string {
  return words(code.split(".").pop() ?? code);
}

/** A long id shortened for a list: "00000000-0000-4000-8000-000000050001" -> "0000…0001". Short ids stay whole. */
export function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id;
}
