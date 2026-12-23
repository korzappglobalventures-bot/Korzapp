import {
  Alert,
  Button,
  Card,
  ErrorState,
  NotFoundState,
  Skeleton,
  buttonVariants,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { logoUrl, StoreApiError } from "./api";
import { useStore } from "./hooks";
import type { StoreProfile } from "./schema";
import { StoreForm } from "./store-form";

function Row({ label, value }: { label: string; value: string | null }) {
  const t = useTranslations("store");
  return (
    <div className="space-y-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={value ? "whitespace-pre-line" : "text-muted-foreground"}>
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
  const editable = !["rejected", "on_hold", "suspended", "closed"].includes(store.status);
  const savedRef = useRef<HTMLDivElement>(null);
  // The form was long; bring the saved message into view where the person is looking (wave 1 T1).
  useEffect(() => {
    if (saved) savedRef.current?.focus();
  }, [saved]);
  return (
    <div className="space-y-4">
      {/* The read-only reason comes first, not under both cards (where the bottom nav hides it). */}
      {store.can_edit ? null : (
        <Alert variant="info">{editable ? t("readOnlyNote") : t("notEditableNote")}</Alert>
      )}
      {saved ? (
        <div ref={savedRef} tabIndex={-1} className="outline-none">
          <Alert variant="success">{t("saved")}</Alert>
        </div>
      ) : null}
      <Card className="space-y-5 p-4">
        <div className="flex items-center gap-4">
          {store.logo_path ? (
            <img
              src={logoUrl(store.logo_path)}
              alt={t("fields.logoAlt")}
              className="size-20 rounded-md border border-border object-cover"
            />
          ) : (
            <div className="grid size-20 place-items-center rounded-md border border-dashed border-border text-center text-xs text-muted-foreground">
              {t("fields.logoNone")}
            </div>
          )}
          <p className="text-xl font-semibold">{store.display_name}</p>
        </div>
        <dl className="space-y-4">
          <Row label={t("fields.description")} value={store.description} />
          <Row label={t("fields.story")} value={store.maker_story} />
        </dl>
      </Card>
      <Card className="space-y-4 p-4">
        <h2 className="text-base font-medium">{t("fields.grievanceTitle")}</h2>
        <dl className="space-y-4">
          <Row label={t("fields.grievanceName")} value={store.grievance.name} />
          <Row label={t("fields.grievancePhone")} value={store.grievance.phone} />
          <Row label={t("fields.grievanceEmail")} value={store.grievance.email} />
        </dl>
      </Card>
      {store.can_edit ? (
        <Button size="lg" block onClick={onEdit}>
          {t("edit")}
        </Button>
      ) : null}
    </div>
  );
}

/** /settings/store: skeleton, error and not-found states, then the read-only view, then the edit form. */
export function StorePage() {
  const t = useTranslations("store");
  const c = useTranslations("common");
  const q = useStore();
  const showSkeleton = useDelayed(q.isPending);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);

  if (q.isError) {
    const notFound = q.error instanceof StoreApiError && q.error.message === "not_found";
    return notFound ? (
      <NotFoundState
        title={t("notFoundTitle")}
        hint={t("notFoundHint")}
        back={
          <Link to="/more" className={buttonVariants({ variant: "outline", size: "lg" })}>
            {c("sellerUi.backToMore")}
          </Link>
        }
      />
    ) : (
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
