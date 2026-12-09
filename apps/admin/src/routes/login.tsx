import { AuthShell } from "@korza/ui";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { LoginForm } from "../features/auth/login-form";
import { supabase } from "../lib/supabase";

export const Route = createFileRoute("/login")({
  // Keep ?next= as an opaque string here; safeNextPath validates it where it is used.
  validateSearch: (search: Record<string, unknown>): { next?: string } =>
    typeof search.next === "string" ? { next: search.next } : {},
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session) throw redirect({ to: "/" });
  },
  component: LoginPage,
});

function LoginPage() {
  const t = useTranslations("common");
  const { next } = Route.useSearch();
  return (
    <AuthShell brand={<span className="text-xl font-semibold">{t("brand")} Admin</span>}>
      <LoginForm next={next} />
    </AuthShell>
  );
}
