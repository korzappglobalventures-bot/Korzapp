import { AppHeader, AppShell } from "@korza/ui";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { SignOutButton } from "../auth/sign-out-button";

/** Signed-in frame of the admin app: header with the app name and sign-out. English only. */
export function AdminShell({ children }: { children: ReactNode }) {
  const t = useTranslations("common");
  return (
    <AppShell
      header={
        <AppHeader appName={t("brand")} appLabel={t("adminApp")} actions={<SignOutButton />} />
      }
      navLabel={t("navigation")}
    >
      {children}
    </AppShell>
  );
}
