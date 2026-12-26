import { Tabs } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { DuplicatesView } from "./duplicates-view";
import { FindView } from "./find-view";
import { QueueView } from "./queue-view";

type Tab = "queue" | "find" | "duplicates";

/** /moderation: the queue, and a finder for products that are already live (to open and take down). */
export function ModerationHome() {
  const t = useTranslations("wave3AdminCatalog");
  const [tab, setTab] = useState<Tab>("queue");
  return (
    <Tabs
      label={t("moderationTabs.label")}
      tabs={[
        { value: "queue", label: t("moderationTabs.queue") },
        { value: "find", label: t("moderationTabs.find") },
        { value: "duplicates", label: t("moderationTabs.duplicates") },
      ]}
      value={tab}
      onValueChange={(v) => setTab(v as Tab)}
    >
      {tab === "queue" ? <QueueView /> : tab === "find" ? <FindView /> : <DuplicatesView />}
    </Tabs>
  );
}
