import { Skeleton, useDelayed } from "@korza/ui";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CreateStoreForm } from "../../features/onboarding/create-store-form";
import { useApplication } from "../../features/onboarding/hooks";

export const Route = createFileRoute("/_session/onboarding/")({ component: OnboardingRoute });

function OnboardingRoute() {
  const t = useTranslations("onboarding");
  const application = useApplication();
  const showSkeleton = useDelayed(application.isPending);

  // Someone who already has an application (a refresh, the Become a Seller link a second time, a second device) goes on at its status page;
  // the create form is only for a person with none (get_my_application answers not_found). Any other error leaves the form usable.
  if (application.isSuccess) return <Navigate to="/onboarding/status" replace />;
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("create.title")}</h1>
      {application.isPending ? (
        // Same frame and heading while the lookup runs: no sideways scroll, no jump when the form arrives.
        <div aria-busy="true" className="h-96">
          {showSkeleton ? <Skeleton className="h-96 w-full" /> : null}
        </div>
      ) : (
        <CreateStoreForm />
      )}
    </main>
  );
}
