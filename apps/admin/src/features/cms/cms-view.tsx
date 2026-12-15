import { useState } from "react";
import { useTranslations } from "use-intl";
import { BannersPanel } from "./banners-panel";
import { CollectionsPanel } from "./collections-panel";

const TABS = ["banners", "collections"] as const;

/** /cms: the home page's banners and curated collections, one tab each. */
export function CmsView() {
  const t = useTranslations("adminCms");
  const [tab, setTab] = useState<(typeof TABS)[number]>("banners");
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("tabsLabel")} className="flex flex-wrap gap-2">
        {TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={k === tab}
            onClick={() => setTab(k)}
            className={`inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              k === tab ? "border-primary bg-primary/10" : "border-border hover:bg-muted"
            }`}
          >
            {t(`tabs.${k}` as never)}
          </button>
        ))}
      </div>
      <div role="tabpanel">{tab === "banners" ? <BannersPanel /> : <CollectionsPanel />}</div>
    </div>
  );
}
