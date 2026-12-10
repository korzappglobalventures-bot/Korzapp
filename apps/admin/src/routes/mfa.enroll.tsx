import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { EnrollForm } from "../features/auth/mfa/enroll-form";
import { mfaRouteGuard } from "../features/auth/mfa/guard";
import { MfaCheckFailed } from "../features/auth/mfa/check-failed";
import { MfaPage } from "../features/auth/mfa/mfa-page";

export const Route = createFileRoute("/mfa/enroll")({
  validateSearch: (search: Record<string, unknown>): { next?: string } =>
    typeof search.next === "string" ? { next: search.next } : {},
  beforeLoad: async ({ search }) => ({ mfa: await mfaRouteGuard("enroll", search.next) }),
  component: EnrollPage,
});

function EnrollPage() {
  const t = useTranslations("mfa");
  const { next } = Route.useSearch();
  const { mfa } = Route.useRouteContext();
  if (mfa === "error") return <MfaCheckFailed />;
  return (
    <MfaPage title={t("enroll.title")} description={t("enroll.description")}>
      <EnrollForm next={next} />
    </MfaPage>
  );
}
