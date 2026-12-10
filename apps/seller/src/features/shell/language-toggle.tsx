import { Button } from "@korza/ui";
import { useTranslations } from "use-intl";
import { useLocale } from "../../i18n/locale-provider";

/** Shows the other language in its own script; the choice is stored by LocaleProvider. */
export function LanguageToggle() {
  const t = useTranslations("common");
  const { locale, setLocale } = useLocale();
  const other = locale === "hi" ? { code: "en", label: "English" } : { code: "hi", label: "हिन्दी" };

  return (
    <Button
      variant="link"
      size="lg"
      lang={other.code}
      aria-label={`${t("language")}: ${other.label}`}
      onClick={() => setLocale(other.code as "en" | "hi")}
    >
      {other.label}
    </Button>
  );
}
