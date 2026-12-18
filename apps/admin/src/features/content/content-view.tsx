import { cn } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { FaqsTab } from "./faqs-tab";
import { PagesTab } from "./pages-tab";

const TABS = ["pages", "faqs"] as const;

/** /content: static and legal pages (versioned, a different person publishes) and FAQs (migration 0207). Notification templates are in /notifications. */
export function ContentView() {
  const t = useTranslations("adminContent");
  const [tab, setTab] = useState<(typeof TABS)[number]>("pages");
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("sectionTabsLabel")} className="flex flex-wrap gap-2">
        {TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={cn(
              "min-h-11 rounded-full border px-4 text-sm font-medium",
              tab === k
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background",
            )}
            onClick={() => setTab(k)}
          >
            {t(`sectionTabs.${k}` as never)}
          </button>
        ))}
      </div>
      {tab === "pages" ? <PagesTab /> : <FaqsTab />}
      <p className="text-sm text-muted-foreground">{t("templatesNote")}</p>
    </div>
  );
}
