import { Button, Card, Field, FormMessage, Input } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { useSaveFssai } from "./hooks";
import type { LicenceRow } from "./schema";

/** 14 digits, spaces ignored (migration 0279); `[VERIFY - counsel]`. */
export const FSSAI_PATTERN = /^[0-9]{14}$/;

/** The shop's FSSAI number, entered once for every food product. Korza staff verify it; customers see it only after that. */
export function FssaiForm({ current }: { current: LicenceRow | undefined }) {
  const t = useTranslations("wave3AdminCatalog");
  const save = useSaveFssai();
  const [number, setNumber] = useState(current?.number ?? "");
  const [expiry, setExpiry] = useState(current?.expires_on ?? "");
  const [bad, setBad] = useState(false);
  const [message, setMessage] = useState<"saved" | "invalid" | "network" | null>(null);
  const today = new Date().toISOString().slice(0, 10);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    const cleaned = number.replace(/\s/g, "");
    if (!FSSAI_PATTERN.test(cleaned) || (expiry !== "" && expiry < today)) {
      setBad(true);
      return;
    }
    setBad(false);
    try {
      await save.mutateAsync({ number: cleaned, expiresOn: expiry === "" ? null : expiry });
      setMessage("saved");
    } catch (err) {
      setMessage(err instanceof Error && err.message === "invalid_input" ? "invalid" : "network");
    }
  };

  return (
    <Card className="p-4">
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3">
        <h2 className="text-base font-semibold">{t("sellerLicences.fssai.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("sellerLicences.fssai.hint")}</p>
        <Field
          label={t("sellerLicences.fssai.numberLabel")}
          required
          {...(bad ? { error: t("sellerLicences.fssai.invalid") } : {})}
        >
          {(control) => (
            <Input
              size="lg"
              inputMode="numeric"
              maxLength={20}
              {...control}
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("sellerLicences.fssai.expiryLabel")}
          optionalLabel={t("sellerLicences.fssai.optional")}
        >
          {(control) => (
            <Input
              size="lg"
              type="date"
              className="w-56"
              min={today}
              {...control}
              value={expiry}
              onChange={(e) => setExpiry(e.target.value)}
            />
          )}
        </Field>
        <FormMessage tone={message === "saved" ? "success" : "error"}>
          {message ? t(`sellerLicences.fssai.${message}`) : null}
        </FormMessage>
        <Button type="submit" size="lg" loading={save.isPending}>
          {t("sellerLicences.fssai.save")}
        </Button>
      </form>
    </Card>
  );
}
