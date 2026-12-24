import { Skeleton, Tabs } from "@korza/ui";
import { useNavigate } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { DeskForbidden } from "../shell/admin-page";
import { usePermissions } from "../shell/use-nav-access";
import { BandsTab } from "./bands-tab";
import { HolidaysTab } from "./holidays-tab";
import { PincodesTab } from "./pincodes-tab";

const TABS = ["holidays", "bands", "served", "cod"] as const;
type Tab = (typeof TABS)[number];

export type PlatformListsSearch = { tab?: Tab };

/** The open tab lives in the URL. */
export function parsePlatformListsSearch(search: Record<string, unknown>): PlatformListsSearch {
  const tab = TABS.find((k) => k === search.tab);
  return tab ? { tab } : {};
}

/** /platform-lists: staff-entered data that nothing reads yet (holiday calendar, delivery fee bands). Key platform.lists.manage. */
export function PlatformListsView({ search }: { search: PlatformListsSearch }) {
  const t = useTranslations("wave3AdminCatalog");
  const navigate = useNavigate();
  const perms = usePermissions(["platform.lists.manage"] as const);
  if (!perms.ready) return <Skeleton className="h-96 w-full" />;
  if (!perms.has("platform.lists.manage")) return <DeskForbidden />;
  const tab: Tab = search.tab ?? "holidays";
  return (
    <Tabs
      label={t("platformLists.title")}
      tabs={TABS.map((k) => ({ value: k, label: t(`platformLists.tabs.${k}`) }))}
      value={tab}
      onValueChange={(next) =>
        void navigate({ to: "/platform-lists", search: { tab: next as Tab }, replace: true })
      }
    >
      {tab === "holidays" ? (
        <HolidaysTab />
      ) : tab === "bands" ? (
        <BandsTab />
      ) : (
        <PincodesTab key={tab} kind={tab} />
      )}
    </Tabs>
  );
}
