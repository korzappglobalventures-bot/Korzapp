import {
  createStoreDefaults,
  createStoreSchema,
  GST_STATES,
  type CreateStoreValues,
} from "@korza/shared";
import { Alert, Button, Field, Input, inputClassName } from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "use-intl";
import { zodResolver } from "../store/zod-resolver";
import { mapCreateError, type CreateErrorKey } from "./create-error";
import { useCreateApplication } from "./hooks";

/** djb2 over the JSON of the values: stable for equal input, different for different input. Not a security hash. */
function hashValues(values: CreateStoreValues): string {
  let h = 5381;
  for (const ch of JSON.stringify(values)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return h.toString(16);
}

const SEGMENTS = [
  { value: "A", label: "segmentA" },
  { value: "B", label: "segmentB" },
  { value: "C", label: "segmentC" },
] as const;

/**
 * "Create your store": the first step of onboarding. Waits for the server (no optimistic state). A retry after a dropped connection
 * reuses the same idempotency key while the values are unchanged, so one tap never creates two applications.
 */
export function CreateStoreForm() {
  const t = useTranslations("onboarding");
  const navigate = useNavigate();
  const create = useCreateApplication();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CreateStoreValues>({
    resolver: zodResolver(createStoreSchema),
    defaultValues: createStoreDefaults,
    mode: "onBlur",
    shouldFocusError: true,
  });
  const [saveError, setSaveError] = useState<CreateErrorKey | null>(null);
  // One id per mounted form. The idempotency key adds a hash of the values, so a retry of the same values reuses the key and a changed value gets a new one.
  const [formId] = useState(() => crypto.randomUUID());

  const err = (name: keyof CreateStoreValues) => {
    const message = errors[name]?.message;
    return message ? t(`create.errors.${message}` as never) : undefined;
  };

  const onSubmit = handleSubmit(async (values) => {
    setSaveError(null);
    try {
      await create.mutateAsync({
        displayName: values.display_name,
        taxSegment: values.tax_segment,
        homeStateCode: values.home_state_code,
        idempotencyKey: `${formId}-${hashValues(values)}`,
      });
      await navigate({ to: "/onboarding/status" });
    } catch (e) {
      setSaveError(mapCreateError(e));
    }
  });

  const busy = isSubmitting || create.isPending;
  const segmentError = err("tax_segment");

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-5">
      <p className="text-muted-foreground">{t("create.intro")}</p>
      {saveError ? (
        <Alert variant="error">
          <p>{t(`create.saveErrors.${saveError}` as never)}</p>
          {saveError === "alreadyHasStore" ? (
            <Link
              to="/onboarding/status"
              className="inline-flex min-h-12 items-center font-medium underline"
            >
              {t("create.viewApplication")}
            </Link>
          ) : null}
        </Alert>
      ) : null}

      <Field
        label={t("create.name")}
        hint={t("create.nameHint")}
        required
        error={err("display_name")}
      >
        {(control) => (
          <Input size="lg" autoComplete="organization" {...control} {...register("display_name")} />
        )}
      </Field>

      <fieldset className="space-y-2" aria-describedby={segmentError ? "segment-error" : undefined}>
        <legend className="text-sm font-medium">
          {t("create.segment")} <span aria-hidden="true">*</span>
        </legend>
        {SEGMENTS.map((s) => (
          <label
            key={s.value}
            className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-border px-3 has-[:checked]:border-primary"
          >
            <input
              type="radio"
              value={s.value}
              className="size-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              {...register("tax_segment")}
            />
            <span>{t(`create.${s.label}` as never)}</span>
          </label>
        ))}
        {segmentError ? (
          <p id="segment-error" role="alert" className="text-sm text-destructive">
            {segmentError}
          </p>
        ) : null}
      </fieldset>

      <Field label={t("create.state")} required error={err("home_state_code")}>
        {(control) => (
          <select
            className={`${inputClassName} h-12`}
            {...control}
            {...register("home_state_code")}
          >
            <option value="">{t("create.statePlaceholder")}</option>
            {GST_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </Field>

      <Button type="submit" size="lg" className="w-full" disabled={busy}>
        {busy ? t("create.creating") : t("create.continue")}
      </Button>
    </form>
  );
}
