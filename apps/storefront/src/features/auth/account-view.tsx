"use client";

import { Button } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useFormStatus } from "react-dom";

function SignOutButton() {
  const t = useTranslations("account");
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="outline" block loading={pending}>
      {pending ? t("signingOut") : t("signOut")}
    </Button>
  );
}

export function AccountView({
  maskedPhone,
  signOutAction,
  ordersHref,
}: {
  maskedPhone: string;
  ordersHref: string;
  signOutAction: () => Promise<void>;
}) {
  const t = useTranslations("account");
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p>{t("signedInAs", { phone: maskedPhone })}</p>
      <a
        href={ordersHref}
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t("ordersLink")}
      </a>
      <form action={signOutAction}>
        <SignOutButton />
      </form>
    </div>
  );
}
