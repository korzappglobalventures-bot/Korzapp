import { Tabs } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { BannersPanel } from "./banners-panel";
import { CollectionsPanel } from "./collections-panel";

const TABS = ["banners", "collections"] as const;
type Tab = (typeof TABS)[number];

/** /cms: the home page's banners and curated collections, one tab each (the shared Tabs, wave 1 T6). */
export function CmsView() {
  const t = useTranslations("adminCms");
  const [tab, setTab] = useState<Tab>("banners");
  return (
    <Tabs
      label={t("tabsLabel")}
      tabs={TABS.map((k) => ({ value: k, label: t(`tabs.${k}`) }))}
      value={tab}
      onValueChange={setTab}
    >
      {tab === "banners" ? <BannersPanel /> : <CollectionsPanel />}
    </Tabs>
  );
}
