import { Tabs } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { MatrixSection } from "./matrix-section";
import { RequestsSection } from "./requests-section";
import { StaffSection } from "./staff-section";

const SECTIONS = ["staff", "requests", "matrix"] as const;
type Section = (typeof SECTIONS)[number];

/** Platform staff access: who holds which role, requests that wait for a second person, and the read-only role matrix. */
export function AdminUsersView() {
  const t = useTranslations("adminAdminUsers");
  const [section, setSection] = useState<Section>("staff");
  return (
    <Tabs
      label={t("sectionTabsLabel")}
      tabs={SECTIONS.map((s) => ({ value: s, label: t(`sectionTabs.${s}`) }))}
      value={section}
      onValueChange={setSection}
    >
      {section === "staff" ? <StaffSection /> : null}
      {section === "requests" ? <RequestsSection /> : null}
      {section === "matrix" ? <MatrixSection /> : null}
    </Tabs>
  );
}
