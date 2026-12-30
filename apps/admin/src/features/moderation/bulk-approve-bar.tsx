import { Alert, Button } from "@korza/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { approveMany, type ApproveSummary } from "./bulk-approve";

const KNOWN = ["maker_checker", "incomplete", "not_reviewable", "stale_version", "forbidden"];

/**
 * "Approve and publish" for the listings picked in the queue: one confirmation that says what will happen, a progress line, and then what was
 * done to each. A listing the server refuses is listed with the reason and a link to open it; rejecting stays on the listing page.
 */
export function BulkApproveBar({
  ids,
  onDone,
}: {
  ids: string[];
  onDone: (summary: ApproveSummary) => void;
}) {
  const t = useTranslations("moderation");
  const tv = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [summary, setSummary] = useState<ApproveSummary | null>(null);
  const [crashed, setCrashed] = useState(false);
  const running = useRef(false);

  const run = async () => {
    if (running.current || ids.length === 0) return;
    running.current = true;
    setAsking(false);
    setSummary(null);
    setCrashed(false);
    setProgress({ done: 0, total: ids.length });
    try {
      const result = await approveMany(ids, {
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setSummary(result);
      onDone(result);
    } catch {
      setCrashed(true);
    } finally {
      running.current = false;
      setProgress(null);
      void qc.invalidateQueries({ queryKey: ["moderation-queue"] });
    }
  };

  const problems = summary?.items.filter((i) => i.result !== "approved");
  return (
    <div className="space-y-3">
      {ids.length > 0 && !asking ? (
        <Button size="lg" disabled={progress !== null} onClick={() => setAsking(true)}>
          {progress
            ? tv("bulk.approving", { done: progress.done, total: progress.total })
            : tv("bulk.approveSelected", { count: ids.length })}
        </Button>
      ) : null}
      {asking ? (
        <Alert variant="info">
          <p className="font-medium">{tv("bulk.confirmTitle", { count: ids.length })}</p>
          <p>{tv("bulk.confirmBody")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="lg" onClick={() => void run()}>
              {tv("bulk.confirmYes", { count: ids.length })}
            </Button>
            <Button size="lg" variant="outline" onClick={() => setAsking(false)}>
              {tv("bulk.cancel")}
            </Button>
          </div>
        </Alert>
      ) : null}
      <div aria-live="polite" className="space-y-2">
        {crashed ? <Alert variant="error">{tv("bulk.crashed")}</Alert> : null}
        {summary ? (
          <>
            <Alert variant={summary.approved > 0 ? "success" : "info"}>
              <p>{tv("bulk.approved", { count: summary.approved })}</p>
              {summary.skipped + summary.failed > 0 ? (
                <p>{tv("bulk.notApproved", { count: summary.skipped + summary.failed })}</p>
              ) : null}
            </Alert>
            {problems && problems.length > 0 ? (
              <ul className="space-y-2">
                {problems.map((p) => (
                  <li key={p.id} className="rounded-md border border-border p-3 text-sm">
                    <p className="font-medium [overflow-wrap:anywhere]">{p.title}</p>
                    <p className="text-muted-foreground">
                      {KNOWN.includes(p.reason ?? "")
                        ? tv(`bulk.reason.${p.reason}`)
                        : tv("bulk.reason.unknown")}
                    </p>
                    <Link
                      to="/moderation/$productId"
                      params={{ productId: p.id }}
                      className="text-primary underline underline-offset-4"
                    >
                      {tv("bulk.open")}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
