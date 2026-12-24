import { FormMessage } from "@korza/ui";
import { useTranslations } from "use-intl";
import type { ActionErrorKey } from "./create-error";

/**
 * The result of a step's save, right above its button (wave 1 T1): a server error, or the "check the fields" line
 * after a failed client check (the first wrong field also takes focus). Rendered always, so the live region exists.
 */
export function StepMessage({
  error,
  checkFields,
}: {
  error: ActionErrorKey | "uploadUnknown" | null;
  checkFields?: boolean;
}) {
  const t = useTranslations("onboarding");
  return (
    <FormMessage tone="error">
      {error
        ? t(`actions.errors.${error}` as never)
        : checkFields
          ? t("actions.checkFields")
          : null}
    </FormMessage>
  );
}
