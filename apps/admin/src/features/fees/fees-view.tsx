import { Card, cn } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { ApprovalsTab } from "./approvals-tab";
import { BulkTab } from "./bulk-tab";
import { CalculatorTab } from "./calculator-tab";
import { RatesTab } from "./rates-tab";
import { RequestsTab } from "./requests-tab";

const TABS = ["rates", "approvals", "requests", "bulk", "calculator"] as const;
type Tab = (typeof TABS)[number];

export function FeesView() {
  const t = useTranslations("adminFees");
  const [tab, setTab] = useState<Tab>("rates");
  const [moved, setMoved] = useState(false);
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("title")} className="flex flex-wrap gap-2">
        {TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => {
              setTab(k);
              setMoved(true);
            }}
            className={cn(
              "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
              tab === k
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background",
            )}
          >
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === "rates" ? <RatesTab focus={moved} /> : null}
      {tab === "approvals" ? <ApprovalsTab focus={moved} /> : null}
      {tab === "requests" ? <RequestsTab focus={moved} /> : null}
      {tab === "bulk" ? <BulkTab focus={moved} /> : null}
      {tab === "calculator" ? <CalculatorTab focus={moved} /> : null}
      <Card className="space-y-1 p-4">
        <h2 className="text-base font-semibold">{t("notBuilt.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("notBuilt.intro")}</p>
        <ul className="list-disc space-y-1 ps-5 text-sm">
          {(["bulkSheet", "minMax", "notices", "gst", "tcsTds", "codFee"] as const).map((k) => (
            <li key={k}>{t(`notBuilt.${k}`)}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
