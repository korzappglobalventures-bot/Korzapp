import { Card, cn } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { CategoriesTab } from "./categories-tab";
import { HsnTab } from "./hsn-tab";

const TABS = ["categories", "hsn"] as const;
type Tab = (typeof TABS)[number];

export function CatalogGovernanceView() {
  const t = useTranslations("adminCatalogGovernance");
  const [tab, setTab] = useState<Tab>("categories");
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("title")} className="flex flex-wrap gap-2">
        {TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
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
      {tab === "categories" ? <CategoriesTab /> : <HsnTab />}
      <Card className="space-y-1 p-4">
        <h2 className="text-base font-semibold">{t("notBuilt.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("notBuilt.intro")}</p>
        <ul className="list-disc space-y-1 ps-5 text-sm">
          {(["takedowns", "duplicates", "brands"] as const).map((k) => (
            <li key={k}>{t(`notBuilt.${k}`)}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
