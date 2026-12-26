import { Skeleton, Tabs } from "@korza/ui";
import { useNavigate } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { DeskForbidden } from "../shell/admin-page";
import { usePermissions } from "../shell/use-nav-access";
import { BannedWordsTab } from "./banned-words-tab";
import { CategoriesTab } from "./categories-tab";
import { HsnTab } from "./hsn-tab";
import { LicenceKindsTab } from "./licence-kinds-tab";

const TABS = ["categories", "hsn", "banned", "licences"] as const;
type Tab = (typeof TABS)[number];

export type GovernanceSearch = { tab?: Tab };

/** The open tab lives in the URL, so a reload or a shared link opens the same tab. */
export function parseGovernanceSearch(search: Record<string, unknown>): GovernanceSearch {
  const tab = TABS.find((k) => k === search.tab);
  return tab ? { tab } : {};
}

/** Who may open each tab (UX only; the server refuses every call without the key). */
const TAB_KEYS: Record<Tab, readonly string[]> = {
  categories: ["catalog.govern"],
  hsn: ["hsn.edit", "hsn.approve"],
  banned: ["catalog.govern"],
  licences: ["catalog.govern"],
};
const ALL_KEYS = ["catalog.govern", "hsn.edit", "hsn.approve"] as const;

/**
 * /catalog-governance: categories and attributes (catalog.govern) and the HSN master (hsn.edit / hsn.approve).
 * Only the tabs this person can open are shown, and the landing tab is the first of them: a finance maker or
 * checker, who holds the HSN keys but not catalog.govern, lands on the HSN tab.
 */
export function CatalogGovernanceView({ search }: { search: GovernanceSearch }) {
  const t = useTranslations("adminCatalogGovernance");
  const w3 = useTranslations("wave3AdminCatalog");
  const navigate = useNavigate();
  const perms = usePermissions(ALL_KEYS);

  if (!perms.ready) return <Skeleton className="h-96 w-full" />;
  const open = TABS.filter((k) => TAB_KEYS[k].some(perms.has));
  if (open.length === 0) return <DeskForbidden />;
  const tab: Tab = search.tab && open.includes(search.tab) ? search.tab : (open[0] as Tab);
  const panel =
    tab === "categories" ? (
      <CategoriesTab />
    ) : tab === "banned" ? (
      <BannedWordsTab />
    ) : tab === "licences" ? (
      <LicenceKindsTab />
    ) : (
      <HsnTab />
    );

  if (open.length === 1) return <div className="space-y-4">{panel}</div>;
  return (
    <Tabs
      label={t("title")}
      tabs={open.map((k) => ({
        value: k,
        label:
          k === "banned"
            ? w3("bannedWords.tab")
            : k === "licences"
              ? w3("licenceKinds.tab")
              : t(`tabs.${k}`),
      }))}
      value={tab}
      onValueChange={(next) =>
        void navigate({ to: "/catalog-governance", search: { tab: next }, replace: true })
      }
    >
      {panel}
    </Tabs>
  );
}
