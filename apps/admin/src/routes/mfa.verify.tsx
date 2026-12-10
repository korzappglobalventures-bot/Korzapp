import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { MfaCheckFailed } from "../features/auth/mfa/check-failed";
import { mfaRouteGuard } from "../features/auth/mfa/guard";
import { MfaPage } from "../features/auth/mfa/mfa-page";
import { VerifyForm } from "../features/auth/mfa/verify-form";

export const Route = createFileRoute("/mfa/verify")({
  validateSearch: (search: Record<string, unknown>): { next?: string } =>
    typeof search.next === "string" ? { next: search.next } : {},
  beforeLoad: async ({ search }) => ({ mfa: await mfaRouteGuard("verify", search.next) }),
  component: VerifyPage,
});

function VerifyPage() {
  const t = useTranslations("mfa");
  const { next } = Route.useSearch();
  const { mfa } = Route.useRouteContext();
  if (mfa === "error") return <MfaCheckFailed />;
  return (
    <MfaPage title={t("verify.title")} description={t("verify.description")}>
      <VerifyForm next={next} />
    </MfaPage>
  );
}
