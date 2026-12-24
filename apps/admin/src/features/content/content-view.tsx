import { Tabs } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { FaqsTab } from "./faqs-tab";
import { PagesTab } from "./pages-tab";

const TABS = ["pages", "faqs"] as const;
type Tab = (typeof TABS)[number];

/** /content: static and legal pages (versioned, a different person publishes) and FAQs (migration 0207). Notification templates are in /notifications. */
export function ContentView() {
  const t = useTranslations("adminContent");
  const [tab, setTab] = useState<Tab>("pages");
  return (
    <div className="space-y-4">
      <Tabs
        label={t("sectionTabsLabel")}
        tabs={TABS.map((k) => ({ value: k, label: t(`sectionTabs.${k}`) }))}
        value={tab}
        onValueChange={setTab}
      >
        {tab === "pages" ? <PagesTab /> : <FaqsTab />}
      </Tabs>
      <p className="text-sm text-muted-foreground">{t("templatesNote")}</p>
    </div>
  );
}
