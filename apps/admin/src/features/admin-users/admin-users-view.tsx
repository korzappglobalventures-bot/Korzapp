import { useState } from "react";
import { useTranslations } from "use-intl";
import { pillClass } from "./common";
import { MatrixSection } from "./matrix-section";
import { RequestsSection } from "./requests-section";
import { StaffSection } from "./staff-section";

const SECTIONS = ["staff", "requests", "matrix"] as const;
type Section = (typeof SECTIONS)[number];

/** Platform staff access: who holds which role, requests that wait for a second person, and the (read-only, draft) role matrix. */
export function AdminUsersView() {
  const t = useTranslations("adminAdminUsers");
  const [section, setSection] = useState<Section>("staff");
  return (
    <div className="space-y-6">
      <div role="tablist" aria-label={t("sectionTabsLabel")} className="flex flex-wrap gap-2">
        {SECTIONS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={section === s}
            onClick={() => setSection(s)}
            className={pillClass(section === s)}
          >
            {t(`sectionTabs.${s}`)}
          </button>
        ))}
      </div>
      {section === "staff" ? <StaffSection /> : null}
      {section === "requests" ? <RequestsSection /> : null}
      {section === "matrix" ? <MatrixSection /> : null}
    </div>
  );
}
