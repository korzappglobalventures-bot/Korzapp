import {
  buildStorePatch,
  storeFormDefaults,
  storeFormSchema,
  STORE_LIMITS,
  toNationalDigits,
  type StoreFormValues,
} from "@korza/shared";
import { Alert, Button, Card, DigitsInput, Field, Input, inputClassName } from "@korza/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { Controller, useForm } from "react-hook-form";
import { useTranslations } from "use-intl";
import { logoUrl, uploadLogo } from "./api";
import { reloadStore, useSaveStore } from "./hooks";
import { compressLogo, isImageFile, LogoError } from "./logo";
import { mapSaveError, type SaveErrorKey } from "./save-error";
import type { StoreProfile } from "./schema";
import { zodResolver } from "./zod-resolver";

const textareaClass = `${inputClassName} h-auto min-h-28 py-2 leading-relaxed`;

type Pending = { blob: Blob; previewUrl: string };

/**
 * Edit form for the store profile. The save waits for the server (no optimistic update); the screen shows the saved
 * state only after the RPC answered. A retry after a dropped connection reuses the same idempotency key, so one
 * tap never saves twice. Server rules (migration 0043) are the authority; this form only catches mistakes early.
 */
export function StoreForm({
  store,
  onDone,
}: {
  store: StoreProfile;
  onDone: (saved: boolean) => void;
}) {
  const t = useTranslations("store");
  const qc = useQueryClient();
  const save = useSaveStore();
  const {
    register,
    control,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<StoreFormValues>({
    resolver: zodResolver(storeFormSchema),
    defaultValues: storeFormDefaults(store),
    mode: "onBlur",
    shouldFocusError: true,
  });

  const [pending, setPending] = useState<Pending | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [logoError, setLogoError] = useState<SaveErrorKey | null>(null);
  const [saveError, setSaveError] = useState<SaveErrorKey | null>(null);
  const uploaded = useRef<{ blob: Blob; path: string } | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const errorBox = useRef<HTMLDivElement>(null);

  // free the preview object URL when it is replaced or the form closes
  useEffect(() => () => (pending ? URL.revokeObjectURL(pending.previewUrl) : undefined), [pending]);
  useEffect(() => {
    if (saveError) errorBox.current?.focus();
  }, [saveError]);

  const name = watch("display_name");
  const description = watch("description");
  const story = watch("maker_story");
  const renamed = name.trim() !== "" && name.trim() !== store.display_name;
  const err = (field: keyof StoreFormValues) => {
    const key = errors[field]?.message;
    return key ? t(`errors.${key}`) : undefined;
  };

  async function pickLogo(file: File | undefined) {
    if (!file) return;
    setLogoError(null);
    if (!isImageFile(file)) {
      setLogoError("logoType");
      return;
    }
    try {
      const blob = await compressLogo(file);
      setRemoveLogo(false);
      setPending({ blob, previewUrl: URL.createObjectURL(blob) });
    } catch (e) {
      setLogoError(e instanceof LogoError && e.message === "type" ? "logoType" : "logoFailed");
    }
  }

  const onSubmit = handleSubmit(async (values) => {
    setSaveError(null);
    try {
      let logo: string | null | undefined = removeLogo ? null : undefined;
      if (pending) {
        // a retry of the same photo reuses the object already uploaded
        if (uploaded.current?.blob !== pending.blob) {
          uploaded.current = {
            blob: pending.blob,
            path: await uploadLogo(store.seller_id, pending.blob),
          };
        }
        logo = uploaded.current.path;
      }
      const patch = buildStorePatch(store, values, logo);
      if (Object.keys(patch).length === 0) {
        onDone(false);
        return;
      }
      const signature = JSON.stringify({ v: store.version, patch });
      if (attempt.current?.signature !== signature) {
        attempt.current = { signature, key: crypto.randomUUID() };
      }
      await save.mutateAsync({
        sellerId: store.seller_id,
        expectedVersion: store.version,
        patch,
        idempotencyKey: attempt.current.key,
      });
      onDone(true);
    } catch (e) {
      setSaveError(mapSaveError(e));
    }
  });

  const shownLogo = removeLogo
    ? null
    : (pending?.previewUrl ?? (store.logo_path ? logoUrl(store.logo_path) : null));

  return (
    <form
      noValidate
      onSubmit={(e: SyntheticEvent<HTMLFormElement>) => void onSubmit(e)}
      className="space-y-6"
      aria-busy={isSubmitting}
    >
      {saveError ? (
        <div ref={errorBox} tabIndex={-1} className="space-y-2 outline-none">
          <Alert variant="error">{t(`saveErrors.${saveError}`)}</Alert>
          {saveError === "stale" ? (
            <Button
              variant="outline"
              size="lg"
              onClick={() => {
                void reloadStore(qc);
                onDone(false);
              }}
            >
              {t("saveErrors.reload")}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="space-y-5 rounded-2xl p-5 lg:col-span-7">
          <h2 className="text-base font-medium">{t("fields.storeDetailsTitle")}</h2>
          <Field label={t("fields.name")} required error={err("display_name")}>
            {(control_) => (
              <Input
                size="lg"
                autoComplete="organization"
                {...control_}
                {...register("display_name")}
              />
            )}
          </Field>
          {renamed ? <Alert variant="info">{t("fields.nameWarning")}</Alert> : null}

          <Field
            label={t("fields.description")}
            hint={`${t("fields.descriptionHint")} ${t("fields.counter", { count: description.length, max: STORE_LIMITS.descriptionMax })}`}
            error={err("description")}
          >
            {(control_) => (
              <textarea
                rows={3}
                className={textareaClass}
                {...control_}
                {...register("description")}
              />
            )}
          </Field>

          <Field
            label={t("fields.story")}
            hint={`${t("fields.storyHint")} ${t("fields.counter", { count: story.length, max: STORE_LIMITS.storyMax })}`}
            error={err("maker_story")}
          >
            {(control_) => (
              <textarea
                rows={6}
                className={textareaClass}
                {...control_}
                {...register("maker_story")}
              />
            )}
          </Field>

          <fieldset className="space-y-3">
            <legend className="text-base font-medium">{t("fields.logo")}</legend>
            {shownLogo ? (
              <img
                src={shownLogo}
                alt={t("fields.logoAlt")}
                className="size-24 rounded-xl border border-border object-cover"
              />
            ) : (
              <p className="text-muted-foreground">{t("fields.logoNone")}</p>
            )}
            {pending ? (
              <p className="text-sm text-muted-foreground">{t("fields.logoPending")}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex h-12 cursor-pointer items-center rounded-md border border-border bg-background px-5 text-base font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
                {store.logo_path || pending ? t("fields.logoChange") : t("fields.logoChoose")}
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    void pickLogo(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              {shownLogo ? (
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => {
                    setPending(null);
                    setRemoveLogo(true);
                  }}
                >
                  {t("fields.logoRemove")}
                </Button>
              ) : null}
            </div>
            {logoError ? <Alert variant="error">{t(`saveErrors.${logoError}`)}</Alert> : null}
          </fieldset>
        </Card>

        <Card className="space-y-4 rounded-2xl p-5 lg:col-span-5">
          <h2 className="text-base font-medium">{t("fields.grievanceTitle")}</h2>
          <Alert variant="info">{t("fields.grievancePublic")}</Alert>
          <Field label={t("fields.grievanceName")} error={err("grievance_name")}>
            {(control_) => (
              <Input size="lg" autoComplete="name" {...control_} {...register("grievance_name")} />
            )}
          </Field>
          <Field
            label={t("fields.grievancePhone")}
            hint={t("fields.grievancePhoneHint")}
            error={err("grievance_phone")}
          >
            {(control_) => (
              <Controller
                control={control}
                name="grievance_phone"
                render={({ field }) => (
                  <DigitsInput
                    size="lg"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    maxDigits={10}
                    sanitize={toNationalDigits}
                    value={field.value}
                    onValueChange={field.onChange}
                    onBlur={field.onBlur}
                    ref={field.ref}
                    {...control_}
                  />
                )}
              />
            )}
          </Field>
          <Field label={t("fields.grievanceEmail")} required error={err("grievance_email")}>
            {(control_) => (
              <Input
                size="lg"
                type="email"
                autoComplete="email"
                {...control_}
                {...register("grievance_email")}
              />
            )}
          </Field>
        </Card>
      </div>

      <div className="sticky bottom-0 -mx-4 flex flex-col gap-3 border-t border-border bg-background/95 p-4 backdrop-blur sm:static sm:mx-0 sm:flex-row sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
        <Button type="submit" size="lg" loading={isSubmitting || save.isPending}>
          {isSubmitting || save.isPending ? t("saving") : t("save")}
        </Button>
        <Button variant="outline" size="lg" onClick={() => onDone(false)} disabled={isSubmitting}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
