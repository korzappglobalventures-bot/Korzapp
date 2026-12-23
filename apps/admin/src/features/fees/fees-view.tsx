import { Tabs } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { ApprovalsTab } from "./approvals-tab";
import { BulkTab } from "./bulk-tab";
import { CalculatorTab } from "./calculator-tab";
import { RatesTab } from "./rates-tab";
import { RequestsTab } from "./requests-tab";

const TABS = ["rates", "approvals", "requests", "bulk", "calculator"] as const;
type Tab = (typeof TABS)[number];

/**
 * The fees desk: commission rates, their approvals, seller requests, bulk changes and a calculator. Every tab's read
 * accepts fees.edit or fees.approve (migrations 0130, 0131), the same keys that open the desk, so every tab is shown;
 * the approve and edit buttons inside a tab follow the person's keys.
 */
export function FeesView() {
  const t = useTranslations("adminFees");
  const [tab, setTab] = useState<Tab>("rates");
  return (
    <Tabs
      label={t("title")}
      tabs={TABS.map((k) => ({ value: k, label: t(`tabs.${k}`) }))}
      value={tab}
      onValueChange={setTab}
    >
      {tab === "rates" ? <RatesTab focus={false} /> : null}
      {tab === "approvals" ? <ApprovalsTab focus={false} /> : null}
      {tab === "requests" ? <RequestsTab focus={false} /> : null}
      {tab === "bulk" ? <BulkTab focus={false} /> : null}
      {tab === "calculator" ? <CalculatorTab focus={false} /> : null}
    </Tabs>
  );
}
