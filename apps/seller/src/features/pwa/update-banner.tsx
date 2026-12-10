import { Button } from "@korza/ui";
import { useTranslations } from "use-intl";

/** Presentational: shown when a new version is waiting. Never reloads by itself. */
export function UpdateBanner({ onReload, onLater }: { onReload: () => void; onLater: () => void }) {
  const t = useTranslations("pwa");
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-3 bottom-20 z-50 mx-auto flex max-w-md items-center gap-3 rounded-lg border border-border bg-card p-3 shadow-lg md:bottom-4"
    >
      <p className="flex-1 text-sm">{t("updateAvailable")}</p>
      <Button type="button" size="lg" onClick={onReload}>
        {t("reload")}
      </Button>
      <Button type="button" size="lg" variant="ghost" onClick={onLater}>
        {t("later")}
      </Button>
    </div>
  );
}
