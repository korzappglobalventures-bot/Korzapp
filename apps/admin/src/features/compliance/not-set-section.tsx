import { useTranslations } from "use-intl";
import { SectionCard } from "./common";
import type { Overview } from "./schema";

const ITEMS = ["retention", "policies", "ranking", "priorPrice", "darkPattern", "actions"] as const;

/** Open policy facts as plain "not set yet" lines. Docs are named, not linked. */
export function NotSetSection({ overview }: { overview: Overview | undefined }) {
  const t = useTranslations("adminCompliance");
  return (
    <SectionCard heading={t("notSet.heading")} hint={t("notSet.hint")}>
      <ul className="space-y-3">
        <li>
          <p className="font-medium">{t("notSet.coolingOff.title")}</p>
          <p className="text-sm text-muted-foreground">
            {overview
              ? overview.cooling_off.source === "approved_row"
                ? t("notSet.coolingOff.approved", { days: overview.cooling_off.days })
                : t("notSet.coolingOff.devDefault", { days: overview.cooling_off.days })
              : "—"}
          </p>
        </li>
        {ITEMS.map((k) => (
          <li key={k}>
            <p className="font-medium">{t(`notSet.items.${k}.title` as never)}</p>
            <p className="text-sm text-muted-foreground">{t(`notSet.items.${k}.text` as never)}</p>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
