import {
  Alert,
  BadgeCheck,
  Button,
  Card,
  ErrorState,
  Field,
  FileInput,
  FormMessage,
  Input,
  NotFoundState,
  RadioGroup,
  RequiredMark,
  Skeleton,
  Textarea,
  buttonVariants,
  cn,
  focusFirstInvalid,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useSellerToast } from "../shell/seller-page";
import { useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { currentPosition } from "../fulfilment/delivery-confirm";
import { compressProductImage, ImageError } from "../products/product-image";
import { uploadEvidence } from "./api";
import { mapMakerError, type MakerErrorKey } from "./errors";
import { useMakerStatus, useRequestMaker } from "./hooks";
import { MAKER_METHODS, type MakerMethod, type MakerStatus, type WorkshopLocation } from "./schema";

const MAX_PHOTOS = 6;
const NOTE_MAX = 500;

type Photo = { id: string; blob: Blob; previewUrl: string };

/** The badge icon's tint by state: success once verified, info while a request is open, destructive
 * when turned down or taken back, muted otherwise (never asked, or a badge that has lapsed). */
const STATE_TONE: Record<MakerStatus["state"], string> = {
  verified: "bg-success/10 text-success",
  pending: "bg-info/10 text-info",
  rejected: "bg-destructive/10 text-destructive",
  revoked: "bg-destructive/10 text-destructive",
  not_requested: "bg-secondary text-muted-foreground",
  expired: "bg-secondary text-muted-foreground",
};

function useDateText() {
  const locale = useLocale();
  return (iso: string | null) => {
    if (!iso) return "";
    const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
    return Number.isNaN(d.getTime())
      ? ""
      : d.toLocaleDateString(locale === "hi" ? "hi-IN" : "en-IN", { dateStyle: "medium" });
  };
}

function StatusCard({ status }: { status: MakerStatus }) {
  const t = useTranslations("sellerMaker");
  const date = useDateText();
  const shown =
    status.state === "pending"
      ? date(status.open_request?.requested_at ?? null)
      : status.state === "expired"
        ? date(status.last_decision?.badge_valid_to ?? null)
        : date(status.badge_valid_to);
  const reason = status.last_decision?.reason;
  const showReason = (status.state === "rejected" || status.state === "revoked") && reason;
  return (
    <Card className="space-y-3 rounded-2xl p-5" role="status">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-full",
            STATE_TONE[status.state],
          )}
        >
          <BadgeCheck className="size-5" />
        </span>
        <h2 className="text-lg font-semibold">
          {t(`state.${status.state}.title`, { date: shown })}
        </h2>
      </div>
      <p>{t(`state.${status.state}.body`, { date: shown })}</p>
      {showReason ? <p className="font-medium">{t("reason", { reason })}</p> : null}
      {status.state === "verified" && status.expiring ? (
        <Alert variant="info">{t("expiring", { date: date(status.badge_valid_to) })}</Alert>
      ) : null}
      {status.state === "verified" && status.open_request ? (
        <Alert variant="info">{t("renewing")}</Alert>
      ) : null}
    </Card>
  );
}

function RequestForm({ status, renew }: { status: MakerStatus; renew: boolean }) {
  const t = useTranslations("sellerMaker");
  const request = useRequestMaker();
  const { toast } = useSellerToast();
  const formRef = useRef<HTMLFormElement>(null);
  const [method, setMethod] = useState<MakerMethod>("sample_review");
  const [note, setNote] = useState("");
  const [video, setVideo] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [location, setLocation] = useState<WorkshopLocation | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationDenied, setLocationDenied] = useState(false);
  const [error, setError] = useState<MakerErrorKey | null>(null);
  const [tooMany, setTooMany] = useState(false);
  const [busy, setBusy] = useState(false);
  // Kept across a failed send, so a retry uploads nothing twice and reuses the same idempotency key.
  const uploaded = useRef(new Map<string, string>());
  const attempt = useRef<{ signature: string; key: string } | null>(null);

  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    setError(null);
    setTooMany(false);
    const next = [...photos];
    for (const file of Array.from(files)) {
      if (next.length >= MAX_PHOTOS) {
        setTooMany(true);
        break;
      }
      try {
        const blob = await compressProductImage(file);
        next.push({ id: crypto.randomUUID(), blob, previewUrl: URL.createObjectURL(blob) });
      } catch (e) {
        setError(mapMakerError(e instanceof ImageError ? new Error(e.message) : e));
      }
    }
    setPhotos(next);
  };

  const removePhoto = (id: string) => {
    setPhotos((list) => list.filter((p) => p.id !== id));
    uploaded.current.delete(id);
  };

  const locate = async () => {
    setLocating(true);
    setLocationDenied(false);
    const fix = await currentPosition();
    setLocating(false);
    if (fix) setLocation(fix);
    else setLocationDenied(true);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (method === "sample_review" && photos.length === 0) {
      setError("evidenceMissing");
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    setBusy(true);
    try {
      const paths: string[] = [];
      for (const p of photos) {
        let path = uploaded.current.get(p.id);
        if (!path) {
          path = await uploadEvidence(status.seller_id, p.blob);
          uploaded.current.set(p.id, path);
        }
        paths.push(path);
      }
      const args = {
        sellerId: status.seller_id,
        method,
        note: note.trim() || null,
        files: paths,
        location,
        videoUrl: video.trim() || null,
      };
      const signature = JSON.stringify(args);
      if (!attempt.current || attempt.current.signature !== signature)
        attempt.current = { signature, key: crypto.randomUUID() };
      await request.mutateAsync({ ...args, idempotencyKey: attempt.current.key });
      toast({ message: t("form.sent"), tone: "success" });
    } catch (err) {
      setError(mapMakerError(err));
    } finally {
      setBusy(false);
    }
  };

  const optional = t("form.optional");
  const evidenceError =
    error === "evidenceMissing"
      ? t("errors.evidenceMissing")
      : tooMany
        ? t("errors.tooManyPhotos", { max: MAX_PHOTOS })
        : error === "photoType" || error === "photoTooLarge" || error === "photoFailed"
          ? t(`errors.${error}`)
          : undefined;
  const formError =
    error && error !== "evidenceMissing" && !evidenceError ? t(`errors.${error}`) : null;

  return (
    <Card className="rounded-2xl p-5">
      <form ref={formRef} onSubmit={(e) => void submit(e)} className="space-y-5" noValidate>
        <h2 className="text-lg font-semibold">{renew ? t("form.titleRenew") : t("form.title")}</h2>
        <RadioGroup
          legend={t("form.method")}
          hint={t("form.methodHint")}
          name="maker-method"
          required
          options={MAKER_METHODS.map((m) => ({ value: m, label: t(`form.methods.${m}`) }))}
          value={method}
          onValueChange={setMethod}
        />

        <Field label={t("form.note")} hint={t("form.noteHint")} optionalLabel={optional}>
          {(p) => (
            <Textarea
              {...p}
              rows={4}
              maxLength={NOTE_MAX}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>

        <div className="space-y-2">
          {photos.length > 0 ? (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {photos.map((p, i) => (
                <li key={p.id} className="relative">
                  <img
                    src={p.previewUrl}
                    alt={t("form.photoAlt", { n: i + 1 })}
                    className="aspect-square w-full rounded-xl border border-border object-cover"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-1 w-full"
                    onClick={() => removePhoto(p.id)}
                    aria-label={t("form.removePhoto", { n: i + 1 })}
                  >
                    {t("form.removePhotoShort")}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <Field
            label={t("form.photos")}
            required={method === "sample_review"}
            optionalLabel={optional}
            hint={
              method === "sample_review"
                ? t("form.photosRequired")
                : t("form.photosHint", { max: MAX_PHOTOS })
            }
            error={evidenceError}
          >
            {(p) => (
              <FileInput
                {...p}
                size="lg"
                buttonLabel={t("form.addPhotos")}
                fileName=""
                accept="image/*"
                multiple
                onChange={(e) => {
                  void addPhotos(e.target.files);
                  e.target.value = "";
                }}
              />
            )}
          </Field>
        </div>

        <div className="space-y-4 rounded-xl border border-border p-4">
          <Field label={t("form.video")} hint={t("form.videoHint")} optionalLabel={optional}>
            {(p) => (
              <Input
                {...p}
                size="lg"
                type="url"
                inputMode="url"
                value={video}
                maxLength={300}
                onChange={(e) => setVideo(e.target.value)}
              />
            )}
          </Field>

          <div className="space-y-2">
            <p className="text-base font-medium">
              {t("form.location")}
              <RequiredMark optionalLabel={optional} />
            </p>
            <p className="text-sm text-muted-foreground">{t("form.locationHint")}</p>
            {location ? (
              <div className="flex flex-wrap items-center gap-3">
                <p role="status">{t("form.locationSaved")}</p>
                <Button type="button" variant="outline" onClick={() => setLocation(null)}>
                  {t("form.locationRemove")}
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={locating}
                onClick={() => void locate()}
              >
                {locating ? t("form.locating") : t("form.locationButton")}
              </Button>
            )}
            {locationDenied ? (
              <p className="text-sm text-muted-foreground">{t("form.locationDenied")}</p>
            ) : null}
          </div>
        </div>

        <div className="space-y-2">
          <FormMessage tone="error">{formError}</FormMessage>
          <Button type="submit" size="lg" block disabled={busy}>
            {busy ? t("form.submitting") : t("form.submit")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** /settings/maker: the badge status in plain words, and the request form when the owner may ask. */
export function MakerPage() {
  const t = useTranslations("sellerMaker");
  const c = useTranslations("common");
  const q = useMakerStatus();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError) {
    if (q.error.message === "not_found") {
      return (
        <NotFoundState
          title={t("notFoundTitle")}
          hint={t("notFoundHint")}
          back={
            <Link to="/more" className={buttonVariants({ variant: "outline", size: "lg" })}>
              {c("sellerUi.backToMore")}
            </Link>
          }
        />
      );
    }
    return (
      <ErrorState
        title={t("loadError")}
        hint={t("loadErrorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  if (q.isPending) {
    return showSkeleton ? (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    ) : null;
  }
  const s = q.data;
  const renew = s.state === "verified" || s.state === "expired";
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground">{t("intro")}</p>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:sticky lg:top-20 lg:col-span-5 lg:self-start">
          <StatusCard status={s} />
        </div>
        <div className="lg:col-span-7">
          {s.can_request ? (
            <RequestForm status={s} renew={renew} />
          ) : s.state === "not_requested" ||
            s.state === "rejected" ||
            s.state === "revoked" ||
            s.state === "expired" ? (
            <Alert variant="info">{t("ownerOnly")}</Alert>
          ) : null}
        </div>
      </div>
    </div>
  );
}
