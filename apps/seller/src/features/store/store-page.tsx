import {
  Alert,
  Button,
  Card,
  EmptyState,
  Skeleton,
  StatusChip,
  Store,
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { logoUrl, StoreApiError } from "./api";
import { useStore } from "./hooks";
import type { StoreProfile } from "./schema";
import { StoreForm } from "./store-form";

function Row({
  label,
  value,
  valueClassName,
}: {
  label: string;
  value: string | null;
  valueClassName?: string;
}) {
  const t = useTranslations("store");
  return (
    <div className="space-y-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd
        className={
          value ? `whitespace-pre-line ${valueClassName ?? ""}` : "italic text-muted-foreground"
        }
      >
        {value ?? t("notAdded")}
      </dd>
    </div>
  );
}

function StoreView({
  store,
  saved,
  onEdit,
}: {
  store: StoreProfile;
  saved: boolean;
  onEdit: () => void;
}) {
  const t = useTranslations("store");
  const ordersT = useTranslations("orders");
  const editable = !["rejected", "on_hold", "suspended", "closed"].includes(store.status);
  const statusKey = `status.seller.${store.status}`;
  const statusLabel = ordersT.has(statusKey as never) ? ordersT(statusKey as never) : store.status;
  return (
    <div className="space-y-5">
      {saved ? <Alert variant="success">{t("saved")}</Alert> : null}
      {store.can_edit ? (
        <div className="flex sm:justify-end">
          <Button size="lg" block className="sm:w-auto" onClick={onEdit}>
            {t("edit")}
          </Button>
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="space-y-5 rounded-2xl p-5 lg:col-span-7">
          <div className="flex items-center gap-4">
            {store.logo_path ? (
              <img
                src={logoUrl(store.logo_path)}
                alt={t("fields.logoAlt")}
                className="size-20 shrink-0 rounded-xl border border-border object-cover"
              />
            ) : (
              <div className="flex size-20 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border p-1 text-center text-xs text-muted-foreground">
                <Store aria-hidden="true" className="size-5" />
                {t("fields.logoNone")}
              </div>
            )}
            <div className="space-y-1.5">
              <p className="text-xl font-semibold">{store.display_name}</p>
              <StatusChip machine="seller" status={store.status} label={statusLabel} />
            </div>
          </div>
          <dl className="space-y-4">
            <Row label={t("fields.description")} value={store.description} />
            <Row label={t("fields.story")} value={store.maker_story} />
          </dl>
        </Card>
        <Card className="space-y-4 rounded-2xl p-5 lg:col-span-5">
          <h2 className="text-base font-medium">{t("fields.grievanceTitle")}</h2>
          <dl className="space-y-4">
            <Row label={t("fields.grievanceName")} value={store.grievance.name} />
            <Row
              label={t("fields.grievancePhone")}
              value={store.grievance.phone}
              valueClassName="tabular-nums"
            />
            <Row label={t("fields.grievanceEmail")} value={store.grievance.email} />
          </dl>
        </Card>
      </div>
      {!store.can_edit ? (
        <Alert variant="info">{editable ? t("readOnlyNote") : t("notEditableNote")}</Alert>
      ) : null}
    </div>
  );
}

/** /settings/store: skeleton, error and not-found states, then the read-only view, then the edit form. */
export function StorePage() {
  const t = useTranslations("store");
  const q = useStore();
  const showSkeleton = useDelayed(q.isPending);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);

  if (q.isError) {
    const notFound = q.error instanceof StoreApiError && q.error.message === "not_found";
    return notFound ? (
      <EmptyState title={t("notFoundTitle")} hint={t("notFoundHint")} />
    ) : (
      <EmptyState
        role="alert"
        title={t("loadError")}
        hint={t("loadErrorHint")}
        action={
          <Button size="lg" onClick={() => void q.refetch()}>
            {t("retry")}
          </Button>
        }
      />
    );
  }
  if (q.isPending) {
    return showSkeleton ? (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    ) : null;
  }

  const store = q.data;
  return editing ? (
    <StoreForm
      store={store}
      onDone={(didSave) => {
        setEditing(false);
        setSaved(didSave);
      }}
    />
  ) : (
    <StoreView
      store={store}
      saved={saved}
      onEdit={() => {
        setSaved(false);
        setEditing(true);
      }}
    />
  );
}
