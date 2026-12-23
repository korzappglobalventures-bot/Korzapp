import {
  Alert,
  BadgeCheck,
  Button,
  Card,
  cn,
  EmptyState,
  Field,
  Plus,
  Skeleton,
  Textarea,
  inputClassName,
  useDelayed,
} from "@korza/ui";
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
const textareaClass = `${inputClassName} h-auto min-h-24 py-2 leading-relaxed`;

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
    } catch (err) {
      setError(mapMakerError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="rounded-2xl p-5">
      <form onSubmit={(e) => void submit(e)} className="space-y-5" noValidate>
        <h2 className="text-lg font-semibold">{renew ? t("form.titleRenew") : t("form.title")}</h2>
        {error ? <Alert variant="error">{t(`errors.${error}`)}</Alert> : null}
        <fieldset className="space-y-2">
          <legend className="text-base font-medium">{t("form.method")}</legend>
          <p className="text-sm text-muted-foreground">{t("form.methodHint")}</p>
          <div className="space-y-2">
            {MAKER_METHODS.map((m) => {
              const selected = method === m;
              return (
                <label
                  key={m}
                  className={cn(
                    "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border p-3.5",
                    selected
                      ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                      : "border-border",
                  )}
                >
                  <input
                    type="radio"
                    name="maker-method"
                    className="size-5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    checked={selected}
                    onChange={() => setMethod(m)}
                  />
                  {t(`form.methods.${m}`)}
                </label>
              );
            })}
          </div>
        </fieldset>

        <Field label={t("form.note")} hint={t("form.noteHint")}>
          {(p) => (
            <Textarea
              {...p}
              rows={4}
              className={textareaClass}
              maxLength={NOTE_MAX}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>

        <div className="space-y-3">
          <p className="text-base font-medium">{t("form.photos")}</p>
          <p className="text-sm text-muted-foreground">
            {method === "sample_review"
              ? t("form.photosRequired")
              : t("form.photosHint", { max: MAX_PHOTOS })}
          </p>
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
                    className="absolute right-1 top-1 size-7 rounded-full bg-background p-0 text-sm leading-none"
                    onClick={() => removePhoto(p.id)}
                    aria-label={t("form.removePhoto", { n: i + 1 })}
                  >
                    ×
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {tooMany ? (
            <p className="text-sm text-destructive">
              {t("errors.tooManyPhotos", { max: MAX_PHOTOS })}
            </p>
          ) : null}
          <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border px-4 py-4 text-center text-sm font-medium text-muted-foreground hover:bg-muted/50 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
            <Plus aria-hidden="true" className="size-5" />
            {t("form.addPhotos")}
            <input
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(e) => {
                void addPhotos(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        </div>

        <div className="space-y-4 rounded-xl border border-border p-4">
          <Field label={t("form.video")} hint={t("form.videoHint")}>
            {(p) => (
              <input
                {...p}
                type="url"
                inputMode="url"
                className={inputClassName}
                value={video}
                maxLength={300}
                onChange={(e) => setVideo(e.target.value)}
              />
            )}
          </Field>

          <div className="space-y-2">
            <p className="text-base font-medium">{t("form.location")}</p>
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
                {locating ? t("form.locating") : t("form.location")}
              </Button>
            )}
            {locationDenied ? (
              <p className="text-sm text-muted-foreground">{t("form.locationDenied")}</p>
            ) : null}
          </div>
        </div>

        <Button type="submit" size="lg" block disabled={busy}>
          {busy ? t("form.submitting") : t("form.submit")}
        </Button>
      </form>
    </Card>
  );
}

/** /settings/maker: the badge status in plain words, and the request form when the owner may ask. */
export function MakerPage() {
  const t = useTranslations("sellerMaker");
  const q = useMakerStatus();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError) {
    const notFound = q.error.message === "not_found";
    return (
      <EmptyState
        role="alert"
        title={notFound ? t("notFoundTitle") : t("loadError")}
        hint={notFound ? t("notFoundHint") : t("loadErrorHint")}
        action={
          notFound ? undefined : <Button onClick={() => void q.refetch()}>{t("retry")}</Button>
        }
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
