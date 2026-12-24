import {
  GST_STATES,
  TAX_SEGMENTS,
  isIndianMobile,
  maskIndianMobile,
  toE164India,
  toNationalDigits,
} from "@korza/shared";
import {
  Alert,
  Button,
  Card,
  Field,
  FormMessage,
  Input,
  Select,
  Skeleton,
  focusFirstInvalid,
} from "@korza/ui";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { AdminPage, DeskForbidden } from "../shell/admin-page";
import { usePermissions } from "../shell/use-nav-access";
import {
  createAssistedApplication,
  createSellerAccount,
  mapAssistedError,
  type AssistedApplication,
  type AssistedErrorKey,
} from "./assisted-api";

const KEY = "sellers.onboard_assisted";
const NAME_MIN = 3;
const NAME_MAX = 60;

type Values = { phone: string; name: string; segment: string; state: string };
type FieldErrors = Partial<Record<keyof Values, string>>;
const EMPTY: Values = { phone: "", name: "", segment: "", state: "" };

/** djb2 over the values: the same values reuse one idempotency key, so a retry never creates two applications. */
function hashValues(v: unknown): string {
  let h = 5381;
  for (const ch of JSON.stringify(v)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return h.toString(16);
}

/**
 * /sellers/new (class A 15): a field agent, standing with the seller, creates the seller's own account for the
 * seller's mobile number and the store application in one form. The seller then signs in to the seller app with
 * that number (OTP) and adds the details, documents and consent. Needs `sellers.onboard_assisted`.
 */
export function AssistedOnboardingPage() {
  const t = useTranslations("adminSellers.assisted");
  const perms = usePermissions([KEY]);
  if (!perms.ready) {
    return (
      <AdminPage title={t("title")} description={t("intro")} narrow>
        <Skeleton className="h-96 w-full" />
      </AdminPage>
    );
  }
  if (!perms.has(KEY)) {
    return (
      <AdminPage title={t("title")} narrow>
        <DeskForbidden />
      </AdminPage>
    );
  }
  return (
    <AdminPage title={t("title")} description={t("intro")} narrow>
      <AssistedForm />
    </AdminPage>
  );
}

function AssistedForm() {
  const t = useTranslations("adminSellers.assisted");
  const tc = useTranslations("onboarding.create");
  const formRef = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState<AssistedErrorKey | null>(null);
  const [done, setDone] = useState<{ app: AssistedApplication; phone: string } | null>(null);
  const [formId, setFormId] = useState(() => crypto.randomUUID());
  // The account made for this phone: a retry after the application step failed must not ask for it again
  // (the Edge Function would answer "already registered").
  const [account, setAccount] = useState<{ phone: string; userId: string } | null>(null);

  const submit = useMutation<AssistedApplication, Error, Values>({
    mutationFn: async (v) => {
      const phone = toE164India(toNationalDigits(v.phone));
      const userId = account?.phone === phone ? account.userId : await createSellerAccount(phone);
      setAccount({ phone, userId });
      return createAssistedApplication({
        ownerUserId: userId,
        displayName: v.name.trim(),
        taxSegment: v.segment,
        homeStateCode: v.state,
        idempotencyKey: `${formId}-${hashValues({ ...v, userId })}`,
      });
    },
  });

  const set = (name: keyof Values) => (value: string) => {
    setValues((v) => ({ ...v, [name]: value }));
    if (errors[name]) setErrors((e) => ({ ...e, [name]: undefined }));
  };

  const validate = (v: Values): FieldErrors => {
    const out: FieldErrors = {};
    if (!isIndianMobile(toNationalDigits(v.phone))) out.phone = t("errors.phone");
    const name = v.name.trim();
    if (name.length < NAME_MIN || name.length > NAME_MAX) out.name = tc("errors.nameLength");
    if (!(TAX_SEGMENTS as readonly string[]).includes(v.segment)) out.segment = t("errors.segment");
    if (!GST_STATES.some((s) => s.code === v.state)) out.state = tc("errors.stateRequired");
    return out;
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    try {
      const app = await submit.mutateAsync(values);
      setDone({ app, phone: toE164India(toNationalDigits(values.phone)) });
    } catch (err) {
      const key = mapAssistedError(err);
      setSaveError(key);
      if (key === "phoneTaken" || key === "phoneInvalid") {
        setErrors((x) => ({ ...x, phone: t(`errors.${key}`) }));
        requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      }
    }
  };

  const again = () => {
    setDone(null);
    setValues(EMPTY);
    setErrors({});
    setSaveError(null);
    setAccount(null);
    setFormId(crypto.randomUUID());
    submit.reset();
  };

  if (done) {
    return (
      <Card className="space-y-4 p-4">
        <h2 className="text-base font-semibold">
          {t("done.title", { name: done.app.display_name })}
        </h2>
        <FormMessage>{t("done.created", { phone: maskIndianMobile(done.phone) })}</FormMessage>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>{t("done.step1")}</li>
          <li>{t("done.step2")}</li>
          <li>{t("done.step3")}</li>
        </ol>
        <div className="flex justify-end">
          <Button variant="outline" onClick={again}>
            {t("done.another")}
          </Button>
        </div>
      </Card>
    );
  }

  const showBanner = saveError && saveError !== "phoneTaken" && saveError !== "phoneInvalid";
  return (
    <Card className="p-4">
      <form ref={formRef} noValidate onSubmit={(e) => void onSubmit(e)} className="space-y-4">
        <Field label={t("phone")} hint={t("phoneHint")} error={errors.phone} required>
          {(c) => (
            <Input
              {...c}
              type="tel"
              inputMode="numeric"
              autoComplete="off"
              maxLength={14}
              className="max-w-64"
              value={values.phone}
              onChange={(e) => set("phone")(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("name")} hint={tc("nameHint")} error={errors.name} required>
          {(c) => (
            <Input
              {...c}
              maxLength={NAME_MAX}
              value={values.name}
              onChange={(e) => set("name")(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("segment")} error={errors.segment} required>
          {(c) => (
            <Select {...c} value={values.segment} onChange={(e) => set("segment")(e.target.value)}>
              <option value="">{t("segmentPlaceholder")}</option>
              {TAX_SEGMENTS.map((s) => (
                <option key={s} value={s}>
                  {tc(`segment${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={tc("state")} error={errors.state} required>
          {(c) => (
            <Select {...c} value={values.state} onChange={(e) => set("state")(e.target.value)}>
              <option value="">{t("statePlaceholder")}</option>
              {GST_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <p className="max-w-prose text-sm text-muted-foreground">{t("consentNote")}</p>
        {showBanner ? <Alert variant="error">{t(`errors.${saveError}`)}</Alert> : null}
        <div className="flex justify-end">
          <Button type="submit" loading={submit.isPending}>
            {t("submit")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
