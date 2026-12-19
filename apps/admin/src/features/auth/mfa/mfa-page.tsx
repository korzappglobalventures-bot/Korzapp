import { AuthShell, BrandMark } from "@korza/ui";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { SignOutButton } from "../sign-out-button";

/** Frame for both MFA screens: brand, heading, the form, and a way out. */
export function MfaPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const t = useTranslations("common");
  return (
    <AuthShell
      brand={
        <span className="flex items-center gap-3 text-xl font-semibold">
          <BrandMark name={t("brand")} className="h-14" />
          <span>Admin</span>
        </span>
      }
    >
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-muted-foreground">{description}</p>
        {children}
        <SignOutButton size="default" block />
      </div>
    </AuthShell>
  );
}
