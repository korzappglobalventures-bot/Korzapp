import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CreateStoreForm } from "../../features/onboarding/create-store-form";

export const Route = createFileRoute("/_session/onboarding/")({ component: OnboardingRoute });

function OnboardingRoute() {
  const t = useTranslations("onboarding");
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("create.title")}</h1>
      <CreateStoreForm />
    </main>
  );
}
