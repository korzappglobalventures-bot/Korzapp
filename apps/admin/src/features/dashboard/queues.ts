import { useQuery, type UseInfiniteQueryResult } from "@tanstack/react-query";
import { fetchReturnPickupStuck } from "../delivery-exceptions/rider-api";
import { useQueue as useSettlementQueue } from "../finance/hooks";
import { useGrievanceQueue } from "../grievances/hooks";
import { useKycQueue } from "../kyc/hooks";
import { useMakerQueue } from "../maker-verifications/hooks";
import { useModerationQueue } from "../moderation/hooks";
import { useSupportQueue } from "../support/hooks";
import { earliest } from "./model";

/**
 * The queues the admin home screen watches. Each one is asked for only when the person may open its desk, so no
 * role makes a call it would be refused. A refusal that still happens ("forbidden") quietly drops that queue.
 */
export type SourceKey =
  "grievances" | "kyc" | "moderation" | "support" | "settlements" | "maker" | "stuckPickups";

export type Severity = "critical" | "warning";

export interface QueueAccess {
  grievances: boolean;
  kyc: boolean;
  moderation: boolean;
  support: boolean;
  settlements: boolean;
  maker: boolean;
  stuckPickups: boolean;
}

export interface Source {
  key: SourceKey;
  to:
    | "/grievances"
    | "/kyc"
    | "/moderation"
    | "/support"
    | "/finance"
    | "/maker-verifications"
    | "/delivery-exceptions";
  severity: Severity;
  state: "loading" | "error" | "ready";
  /** Rows waiting (a lower bound when `more`: queues return pages, not totals). */
  count: number;
  more: boolean;
  /** When the oldest loaded item started waiting. */
  oldestAt: string | null;
  /** Grievances only: the earliest deadline already missed among the loaded items. */
  overdueSince: string | null;
  retry: () => void;
}

export type WaitingLink =
  | { to: "/kyc/$sellerId"; params: { sellerId: string } }
  | { to: "/moderation/$productId"; params: { productId: string } }
  | { to: "/support/$ticketId"; params: { ticketId: string } }
  | { to: "/grievances/$grievanceId"; params: { grievanceId: string } }
  | { to: "/maker-verifications/$id"; params: { id: string } }
  | { to: "/finance" };

export interface WaitingItem {
  id: string;
  source: Exclude<SourceKey, "stuckPickups">;
  /** The main words of the row: a shop, a product, a ticket subject, a grievance number. */
  title: string;
  /** Who it comes from, when that is known. */
  from: string | null;
  since: string;
  /** A statutory deadline has already been missed. */
  overdue: boolean;
  link: WaitingLink;
}

export interface DashboardQueues {
  sources: Source[];
  waiting: WaitingItem[];
  /** True while any asked queue has not answered yet. */
  pending: boolean;
}

type Paged<P> = UseInfiniteQueryResult<{ pages: P[] }, Error>;

const isForbidden = (q: { isError: boolean; error: Error | null }) =>
  q.isError && q.error?.message === "forbidden";

function stateOf(q: { isPending: boolean; isError: boolean }): Source["state"] {
  return q.isPending ? "loading" : q.isError ? "error" : "ready";
}

function pagesOf<P>(q: Paged<P> | { data?: { pages: P[] } | undefined }): P[] {
  return q.data?.pages ?? [];
}

export function useDashboardQueues(access: QueueAccess): DashboardQueues {
  const kyc = useKycQueue("kyc_pending", { enabled: access.kyc });
  const moderation = useModerationQueue({ enabled: access.moderation });
  const support = useSupportQueue(null, "unassigned", null, "newest", { enabled: access.support });
  const grievances = useGrievanceQueue(null, "breached", { enabled: access.grievances });
  const settlements = useSettlementQueue("pending", access.settlements);
  const maker = useMakerQueue("pending", { enabled: access.maker });
  const stuck = useQuery({
    queryKey: ["admin-rider", "return-pickups-stuck"],
    queryFn: fetchReturnPickupStuck,
    enabled: access.stuckPickups,
    retry: false,
  });

  const sources: Source[] = [];
  const waiting: WaitingItem[] = [];
  let pending = false;
  const add = (s: Source) => {
    if (s.state === "loading") pending = true;
    sources.push(s);
  };

  if (access.grievances && !isForbidden(grievances)) {
    const items = pagesOf(grievances).flatMap((p) => p.items);
    const overdueDates = items.flatMap((i) => [
      i.ack_overdue ? i.acknowledge_due_at : null,
      i.resolve_overdue ? i.resolve_due_at : null,
    ]);
    add({
      key: "grievances",
      to: "/grievances",
      severity: "critical",
      state: stateOf(grievances),
      // the desk's own count of open grievances with a recorded breach, whatever the page size
      count: grievances.data?.pages[0]?.breached_count ?? 0,
      more: false,
      oldestAt: earliest(items.map((i) => i.received_at)),
      overdueSince: earliest(overdueDates),
      retry: () => void grievances.refetch(),
    });
    for (const i of items)
      waiting.push({
        id: i.id,
        source: "grievances",
        title: i.grievance_no,
        from: i.against_type,
        since: i.received_at,
        overdue: i.ack_overdue || i.resolve_overdue || i.ack_breached || i.resolve_breached,
        link: { to: "/grievances/$grievanceId", params: { grievanceId: i.id } },
      });
  }

  if (access.kyc && !isForbidden(kyc)) {
    const items = pagesOf(kyc).flatMap((p) => p.items);
    add({
      key: "kyc",
      to: "/kyc",
      severity: "warning",
      state: stateOf(kyc),
      count: items.length,
      more: kyc.hasNextPage,
      oldestAt: earliest(items.map((i) => i.submitted_at)),
      overdueSince: null,
      retry: () => void kyc.refetch(),
    });
    for (const i of items)
      waiting.push({
        id: i.seller_id,
        source: "kyc",
        title: i.display_name,
        from: null,
        since: i.submitted_at,
        overdue: false,
        link: { to: "/kyc/$sellerId", params: { sellerId: i.seller_id } },
      });
  }

  if (access.moderation && !isForbidden(moderation)) {
    const pages = pagesOf(moderation);
    const items = pages.flatMap((p) => p.items);
    add({
      key: "moderation",
      to: "/moderation",
      severity: "warning",
      state: stateOf(moderation),
      count: pages[0]?.total ?? items.length,
      more: false,
      oldestAt: earliest(items.map((i) => i.submitted_at)),
      overdueSince: null,
      retry: () => void moderation.refetch(),
    });
    for (const i of items)
      waiting.push({
        id: i.product_id,
        source: "moderation",
        title: i.title,
        from: i.seller.display_name,
        since: i.submitted_at,
        overdue: false,
        link: { to: "/moderation/$productId", params: { productId: i.product_id } },
      });
  }

  if (access.support && !isForbidden(support)) {
    const items = pagesOf(support).flatMap((p) => p.items);
    add({
      key: "support",
      to: "/support",
      severity: "warning",
      state: stateOf(support),
      count: items.length,
      more: support.hasNextPage,
      oldestAt: earliest(items.map((i) => i.created_at)),
      overdueSince: null,
      retry: () => void support.refetch(),
    });
    for (const i of items)
      waiting.push({
        id: i.id,
        source: "support",
        title: `${i.ticket_no} · ${i.subject}`,
        from: i.requester_type ?? null,
        since: i.created_at,
        overdue: false,
        link: { to: "/support/$ticketId", params: { ticketId: i.id } },
      });
  }

  if (access.settlements && !isForbidden(settlements)) {
    const items = pagesOf(settlements).flatMap((p) => p.items);
    add({
      key: "settlements",
      to: "/finance",
      severity: "warning",
      state: stateOf(settlements),
      count: items.length,
      more: settlements.hasNextPage,
      oldestAt: earliest(items.map((i) => i.requested_at)),
      overdueSince: null,
      retry: () => void settlements.refetch(),
    });
    for (const i of items)
      waiting.push({
        id: i.id,
        source: "settlements",
        title: i.seller_name ?? i.seller_id,
        from: null,
        since: i.requested_at,
        overdue: false,
        link: { to: "/finance" },
      });
  }

  if (access.maker && !isForbidden(maker)) {
    const items = pagesOf(maker).flatMap((p) => p.items);
    add({
      key: "maker",
      to: "/maker-verifications",
      severity: "warning",
      state: stateOf(maker),
      count: items.length,
      more: maker.hasNextPage,
      oldestAt: earliest(items.map((i) => i.requested_at)),
      overdueSince: null,
      retry: () => void maker.refetch(),
    });
    for (const i of items)
      waiting.push({
        id: i.id,
        source: "maker",
        title: i.shop,
        from: null,
        since: i.requested_at,
        overdue: false,
        link: { to: "/maker-verifications/$id", params: { id: i.id } },
      });
  }

  // A failed read of this one shows nothing at all (the rider chain is usually off), as before.
  if (access.stuckPickups && stuck.data) {
    add({
      key: "stuckPickups",
      to: "/delivery-exceptions",
      severity: "warning",
      state: "ready",
      count: stuck.data.count,
      more: false,
      oldestAt: null,
      overdueSince: null,
      retry: () => void stuck.refetch(),
    });
  }

  return { sources, waiting, pending };
}
