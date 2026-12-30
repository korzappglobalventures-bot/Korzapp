import { Alert, Button } from "@korza/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { submitMany, type BulkSummary } from "./bulk-submit";

/** One line for what is still missing on a product, in plain words (never a raw code). */
function missingWords(
  keys: string[],
  tv: (key: string, values?: Record<string, string | number>) => string,
  has: (key: string) => boolean,
): string {
  const words = keys.map((k) => {
    if (k === "image") return tv("actions.missing.image");
    if (k.startsWith("attribute:")) return tv("actions.missing.attributeUnknown");
    if (k.startsWith("price:")) return tv("actions.missing.price", { sku: k.slice(6) });
    return has(`actions.missing.${k}`) ? tv(`actions.missing.${k}`) : tv("actions.missing.other");
  });
  return [...new Set(words)].join("; ");
}

/**
 * "Send for review" for many products at once: the button, a progress line while it runs, and then what happened to each one. Products that
 * cannot be sent yet are listed with what is missing and a link to open them; the rest are sent.
 */
export function BulkSubmit({
  ids,
  label,
  onDone,
}: {
  ids: string[];
  label: string;
  onDone?: (summary: BulkSummary) => void;
}) {
  const t = useTranslations("products");
  const tv = t as unknown as (key: string, values?: Record<string, string | number>) => string;
  const qc = useQueryClient();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [summary, setSummary] = useState<BulkSummary | null>(null);
  const [crashed, setCrashed] = useState(false);
  const running = useRef(false);

  const run = async () => {
    if (running.current || ids.length === 0) return;
    running.current = true;
    setSummary(null);
    setCrashed(false);
    setProgress({ done: 0, total: ids.length });
    try {
      const result = await submitMany(ids, {
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setSummary(result);
      onDone?.(result);
    } catch {
      setCrashed(true);
    } finally {
      running.current = false;
      setProgress(null);
      void qc.invalidateQueries({ queryKey: ["seller-products"] });
      void qc.invalidateQueries({ queryKey: ["seller-product"] });
    }
  };

  const problems = summary?.items.filter((i) => i.result === "blocked" || i.result === "failed");
  return (
    <div className="space-y-3">
      <Button size="lg" disabled={progress !== null || ids.length === 0} onClick={() => void run()}>
        {progress
          ? tv("bulkSubmit.sending", { done: progress.done, total: progress.total })
          : label}
      </Button>
      <div aria-live="polite" className="space-y-2">
        {crashed ? <Alert variant="error">{tv("bulkSubmit.crashed")}</Alert> : null}
        {summary ? (
          <>
            <Alert variant={summary.sent > 0 ? "success" : "info"}>
              <p>{tv("bulkSubmit.sent", { count: summary.sent })}</p>
              {summary.blocked > 0 ? (
                <p>{tv("bulkSubmit.blocked", { count: summary.blocked })}</p>
              ) : null}
              {summary.failed > 0 ? (
                <p>{tv("bulkSubmit.failed", { count: summary.failed })}</p>
              ) : null}
              {summary.skipped > 0 ? (
                <p>{tv("bulkSubmit.skipped", { count: summary.skipped })}</p>
              ) : null}
            </Alert>
            {problems && problems.length > 0 ? (
              <ul className="space-y-2">
                {problems.map((p) => (
                  <li key={p.id} className="rounded-md border border-border p-3 text-sm">
                    <p className="font-medium [overflow-wrap:anywhere]">{p.title}</p>
                    <p className="text-muted-foreground">
                      {p.result === "blocked"
                        ? missingWords(p.missing, tv, (k) => t.has(k as never))
                        : tv("bulkSubmit.failedLine")}
                    </p>
                    <Link
                      to="/products/$productId"
                      params={{ productId: p.id }}
                      className="text-primary underline underline-offset-4"
                    >
                      {tv("bulkSubmit.open")}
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
