import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  fromIstInputValue,
  navIcons,
  toIstInputValue,
  useDelayed,
} from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { bannerUrl, uploadBanner } from "./api";
import { mapCmsError, type CmsErrorKey } from "./errors";
import { useCmsHome, useReorderBanners, useSaveBanner, useSetBannerActive } from "./hooks";
import { CmsEmpty, CmsListSkeleton, CmsLoadError, CmsStatusChip } from "./cms-common";
import { BannerImageError, compressBanner } from "./image";
import type { Banner, BannerPatch } from "./schema";

/**
 * Banner times are typed and listed in India time (IST), whatever the browser's own zone (admin-platform-1): the
 * picker reads and writes Asia/Kolkata through the shared helpers, and the list prints the same zone.
 */
function formatIst(iso: string, locale: "en" | "hi"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(d);
}

function BannerForm({ banner, onDone }: { banner: Banner | null; onDone: () => void }) {
  const t = useTranslations("adminCms");
  const save = useSaveBanner();
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState({
    alt_en: banner?.alt_en ?? "",
    alt_hi: banner?.alt_hi ?? "",
    label_en: banner?.label_en ?? "",
    label_hi: banner?.label_hi ?? "",
    link: banner?.link ?? "",
    starts_at: toIstInputValue(banner?.starts_at ?? null),
    ends_at: toIstInputValue(banner?.ends_at ?? null),
  });
  const [error, setError] = useState<CmsErrorKey | null>(null);
  const [missingFile, setMissingFile] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!banner && !file) {
      setMissingFile(true);
      return;
    }
    setMissingFile(false);
    try {
      const patch: BannerPatch = {
        alt_en: f.alt_en.trim(),
        alt_hi: f.alt_hi.trim() || null,
        label_en: f.label_en.trim() || null,
        label_hi: f.label_hi.trim() || null,
        link: f.link.trim(),
        starts_at: fromIstInputValue(f.starts_at),
        ends_at: fromIstInputValue(f.ends_at),
      };
      if (file) patch.image_path = await uploadBanner(await compressBanner(file));
      await save.mutateAsync({
        id: banner?.id ?? null,
        expectedVersion: banner?.version ?? null,
        patch,
        key: crypto.randomUUID(),
      });
      onDone();
    } catch (err) {
      setError(err instanceof BannerImageError ? "upload" : mapCmsError(err));
    }
  };

  return (
    <Card className="p-4">
      <form
        onSubmit={(e) => void submit(e)}
        noValidate
        className="space-y-3"
        aria-label={banner ? t("banners.editTitle") : t("banners.newTitle")}
      >
        <h2 className="font-medium">{banner ? t("banners.editTitle") : t("banners.newTitle")}</h2>
        <Field
          label={t("banners.image")}
          hint={t("banners.imageHint")}
          required={!banner}
          error={missingFile ? t("banners.imageRequired") : undefined}
        >
          {(c) => (
            <Input
              {...c}
              type="file"
              accept="image/*"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          )}
        </Field>
        <Field label={t("banners.altEn")} required>
          {(c) => <Input {...c} value={f.alt_en} maxLength={200} onChange={set("alt_en")} />}
        </Field>
        <Field label={t("banners.altHi")}>
          {(c) => <Input {...c} value={f.alt_hi} maxLength={200} onChange={set("alt_hi")} />}
        </Field>
        <Field label={t("banners.labelEn")}>
          {(c) => <Input {...c} value={f.label_en} maxLength={80} onChange={set("label_en")} />}
        </Field>
        <Field label={t("banners.labelHi")}>
          {(c) => <Input {...c} value={f.label_hi} maxLength={80} onChange={set("label_hi")} />}
        </Field>
        <Field label={t("banners.link")} hint={t("banners.linkHint")} required>
          {(c) => <Input {...c} value={f.link} maxLength={500} onChange={set("link")} />}
        </Field>
        <Field label={t("banners.startsAt")} hint={t("banners.windowHint")}>
          {(c) => (
            <Input {...c} type="datetime-local" value={f.starts_at} onChange={set("starts_at")} />
          )}
        </Field>
        <Field label={t("banners.endsAt")}>
          {(c) => (
            <Input {...c} type="datetime-local" value={f.ends_at} onChange={set("ends_at")} />
          )}
        </Field>
        {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? t("working") : t("save")}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function BannerRow({ banner, index, ids }: { banner: Banner; index: number; ids: string[] }) {
  const t = useTranslations("adminCms");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const active = useSetBannerActive();
  const reorder = useReorderBanners();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<CmsErrorKey | null>(null);
  const run = async (p: Promise<unknown>) => {
    setError(null);
    try {
      await p;
    } catch (e) {
      setError(mapCmsError(e));
    }
  };
  const move = (by: -1 | 1) => {
    const next = [...ids];
    const j = index + by;
    [next[index], next[j]] = [next[j]!, next[index]!];
    return run(reorder.mutateAsync({ ids: next, key: crypto.randomUUID() }));
  };
  if (editing)
    return (
      <li>
        <BannerForm banner={banner} onDone={() => setEditing(false)} />
      </li>
    );
  // A sentence for every shape of range, never "From no limit to ..." (admin-platform-1).
  const from = banner.starts_at ? formatIst(banner.starts_at, locale) : null;
  const to = banner.ends_at ? formatIst(banner.ends_at, locale) : null;
  const win =
    from && to
      ? t("banners.window", { from, to })
      : from
        ? t("banners.windowFrom", { from })
        : to
          ? t("banners.windowUntil", { to })
          : t("banners.noWindow");
  return (
    <li>
      <Card className="flex flex-wrap gap-3 p-3">
        <img
          src={bannerUrl(banner.image_path)}
          alt=""
          className="h-16 w-28 shrink-0 rounded-md bg-muted object-cover"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium">{banner.alt_en}</p>
          <p className="break-all text-sm text-muted-foreground">{banner.link}</p>
          <p className="text-sm text-muted-foreground">{win}</p>
          <CmsStatusChip
            state={!banner.is_active ? "inactive" : banner.live_now ? "live" : "scheduled"}
          />
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Button
            variant="outline"
            disabled={index === 0 || reorder.isPending}
            onClick={() => void move(-1)}
            aria-label={t("moveUp", { name: banner.alt_en })}
          >
            ↑
          </Button>
          <Button
            variant="outline"
            disabled={index === ids.length - 1 || reorder.isPending}
            onClick={() => void move(1)}
            aria-label={t("moveDown", { name: banner.alt_en })}
          >
            ↓
          </Button>
          <Button variant="outline" onClick={() => setEditing(true)}>
            {t("edit")}
          </Button>
          {/* A row toggle is outline either way: "Add a banner" stays the one primary on the panel (wave 1 T2). */}
          <Button
            variant="outline"
            disabled={active.isPending}
            onClick={() =>
              void run(
                active.mutateAsync({
                  id: banner.id,
                  active: !banner.is_active,
                  expectedVersion: banner.version,
                  key: crypto.randomUUID(),
                }),
              )
            }
          >
            {banner.is_active ? t("deactivate") : t("activate")}
          </Button>
        </div>
        {error ? (
          <Alert variant="error" className="w-full">
            {t(`errors.${error}` as never)}
          </Alert>
        ) : null}
      </Card>
    </li>
  );
}

export function BannersPanel() {
  const t = useTranslations("adminCms");
  const q = useCmsHome();
  const showSkeleton = useDelayed(q.isPending);
  const [adding, setAdding] = useState(false);
  if (q.isError)
    return (
      <CmsLoadError error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
    );
  if (q.isPending) return <CmsListSkeleton visible={showSkeleton} />;
  const banners = q.data.banners;
  const ids = banners.map((b) => b.id);
  return (
    <div className="space-y-3">
      <p className="max-w-prose text-sm text-muted-foreground">
        {t("banners.intro", { max: q.data.limits.max_active_banners })}
      </p>
      {adding ? (
        <BannerForm banner={null} onDone={() => setAdding(false)} />
      ) : (
        <Button variant="outline" onClick={() => setAdding(true)}>
          {t("banners.add")}
        </Button>
      )}
      {banners.length === 0 ? (
        <Card>
          <CmsEmpty
            icon={<navIcons.cms />}
            title={t("banners.empty")}
            hint={t("banners.emptyHint")}
          />
        </Card>
      ) : (
        <ul className="space-y-3">
          {banners.map((b, i) => (
            <BannerRow key={b.id} banner={b} index={i} ids={ids} />
          ))}
        </ul>
      )}
    </div>
  );
}
