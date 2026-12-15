import { formatPaise } from "@korza/shared";
import { Alert, Button, Card, EmptyState, Field, Input, Skeleton, useDelayed } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { mapCmsError, type CmsErrorKey } from "./errors";
import {
  useCmsHome,
  useCollection,
  useProductSearch,
  useReorderCollections,
  useSaveCollection,
  useSetCollectionActive,
  useSetCollectionItems,
} from "./hooks";
import type { Collection, CollectionItem } from "./schema";

const KINDS = ["curated", "deals"] as const;

function TitleForm({ collection, onDone }: { collection: Collection | null; onDone: () => void }) {
  const t = useTranslations("adminCms");
  const save = useSaveCollection();
  const [f, setF] = useState({
    title_en: collection?.title_en ?? "",
    title_hi: collection?.title_hi ?? "",
    kind: collection?.kind ?? ("curated" as (typeof KINDS)[number]),
  });
  const [error, setError] = useState<CmsErrorKey | null>(null);
  const [bad, setBad] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!f.title_en.trim()) {
      setBad(true);
      return;
    }
    setBad(false);
    try {
      await save.mutateAsync({
        id: collection?.id ?? null,
        expectedVersion: collection?.version ?? null,
        patch: { title_en: f.title_en.trim(), title_hi: f.title_hi.trim() || null, kind: f.kind },
        key: crypto.randomUUID(),
      });
      onDone();
    } catch (err) {
      setError(mapCmsError(err));
    }
  };
  return (
    <Card className="p-4">
      <form
        onSubmit={(e) => void submit(e)}
        noValidate
        className="space-y-3"
        aria-label={collection ? t("collections.editTitle") : t("collections.newTitle")}
      >
        <h2 className="font-medium">
          {collection ? t("collections.editTitle") : t("collections.newTitle")}
        </h2>
        <Field
          label={t("collections.titleEn")}
          required
          error={bad ? t("collections.titleRequired") : undefined}
        >
          {(c) => (
            <Input
              {...c}
              value={f.title_en}
              maxLength={80}
              onChange={(e) => setF((p) => ({ ...p, title_en: e.target.value }))}
            />
          )}
        </Field>
        <Field label={t("collections.titleHi")}>
          {(c) => (
            <Input
              {...c}
              value={f.title_hi}
              maxLength={80}
              onChange={(e) => setF((p) => ({ ...p, title_hi: e.target.value }))}
            />
          )}
        </Field>
        <Field label={t("collections.kind")} hint={t("collections.kindHint")}>
          {(c) => (
            <select
              {...c}
              value={f.kind}
              onChange={(e) =>
                setF((p) => ({ ...p, kind: e.target.value as (typeof KINDS)[number] }))
              }
              className="h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`collections.kinds.${k}` as never)}
                </option>
              ))}
            </select>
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

/** The ordered product list of one collection: search, add, move, remove, then save the whole list. */
function ItemsEditor({ collection, max }: { collection: Collection; max: number }) {
  const t = useTranslations("adminCms");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const detail = useCollection(collection.id);
  const save = useSetCollectionItems();
  const [items, setItems] = useState<CollectionItem[] | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState<CmsErrorKey | null>(null);
  const [saved, setSaved] = useState(false);
  const hits = useProductSearch(q);
  const list = items ?? detail.data?.items ?? [];
  const edit = (next: CollectionItem[]) => {
    setItems(next);
    setSaved(false);
  };
  const move = (i: number, by: -1 | 1) => {
    const next = [...list];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    edit(next);
  };
  if (detail.isError) return <Alert variant="error">{t("errorTitle")}</Alert>;
  if (!detail.data) return <Skeleton className="h-16 w-full" />;
  const submit = async () => {
    setError(null);
    try {
      const out = await save.mutateAsync({
        id: collection.id,
        productIds: list.map((i) => i.product_id),
        expectedVersion: detail.data.version,
        key: crypto.randomUUID(),
      });
      setItems(null);
      setSaved(true);
      void out;
    } catch (e) {
      setError(mapCmsError(e));
    }
  };
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <h2 className="font-medium">{t("items.title", { count: list.length, max })}</h2>
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("items.empty")}</p>
      ) : (
        <ol className="space-y-2">
          {list.map((i, idx) => (
            <li key={i.product_id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1">
                {i.title}
                {!i.for_sale ? (
                  <span className="ml-2 text-muted-foreground">{t("items.offSale")}</span>
                ) : null}
              </span>
              <Button
                variant="outline"
                disabled={idx === 0}
                onClick={() => move(idx, -1)}
                aria-label={t("moveUp", { name: i.title })}
              >
                ↑
              </Button>
              <Button
                variant="outline"
                disabled={idx === list.length - 1}
                onClick={() => move(idx, 1)}
                aria-label={t("moveDown", { name: i.title })}
              >
                ↓
              </Button>
              <Button
                variant="ghost"
                onClick={() => edit(list.filter((x) => x.product_id !== i.product_id))}
                aria-label={t("items.remove", { name: i.title })}
              >
                {t("items.removeShort")}
              </Button>
            </li>
          ))}
        </ol>
      )}
      <Field label={t("items.search")} hint={t("items.searchHint")}>
        {(c) => <Input {...c} value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} />}
      </Field>
      {hits.data && hits.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("items.noHits")}</p>
      ) : null}
      {hits.data && hits.data.length > 0 ? (
        <ul className="space-y-1">
          {hits.data.map((h) => {
            const already = list.some((x) => x.product_id === h.product_id);
            return (
              <li key={h.product_id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1">
                  {h.title} · {h.seller} · {formatPaise(h.price_paise, locale)}
                </span>
                <Button
                  variant="outline"
                  disabled={already || list.length >= max}
                  onClick={() =>
                    edit([...list, { product_id: h.product_id, title: h.title, for_sale: true }])
                  }
                  aria-label={
                    already ? `${t("items.added")}: ${h.title}` : t("items.add", { name: h.title })
                  }
                >
                  {already ? t("items.added") : t("items.addShort")}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      {saved ? <Alert variant="success">{t("items.saved")}</Alert> : null}
      <Button disabled={save.isPending || items === null} onClick={() => void submit()}>
        {save.isPending ? t("working") : t("items.save")}
      </Button>
    </div>
  );
}

function CollectionRow({
  collection,
  index,
  ids,
  max,
}: {
  collection: Collection;
  index: number;
  ids: string[];
  max: number;
}) {
  const t = useTranslations("adminCms");
  const active = useSetCollectionActive();
  const reorder = useReorderCollections();
  const [mode, setMode] = useState<"view" | "title" | "items">("view");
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
  if (mode === "title")
    return (
      <li>
        <TitleForm collection={collection} onDone={() => setMode("view")} />
      </li>
    );
  return (
    <li>
      <Card className="space-y-3 p-3">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium">
              {collection.title_en}
              <span className="ml-2 rounded-full border border-border bg-muted px-2 py-0.5 text-xs">
                {t(`collections.kinds.${collection.kind}` as never)}
              </span>
            </p>
            <p className="text-sm text-muted-foreground">
              {t("collections.count", { count: collection.item_count })}
            </p>
            <p className="text-sm font-medium">
              {collection.is_active ? t("status.live") : t("status.inactive")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={index === 0 || reorder.isPending}
              onClick={() => void move(-1)}
              aria-label={t("moveUp", { name: collection.title_en })}
            >
              ↑
            </Button>
            <Button
              variant="outline"
              disabled={index === ids.length - 1 || reorder.isPending}
              onClick={() => void move(1)}
              aria-label={t("moveDown", { name: collection.title_en })}
            >
              ↓
            </Button>
            <Button variant="outline" onClick={() => setMode("title")}>
              {t("edit")}
            </Button>
            <Button
              variant="outline"
              onClick={() => setMode(mode === "items" ? "view" : "items")}
              aria-expanded={mode === "items"}
            >
              {t("collections.products")}
            </Button>
            <Button
              variant={collection.is_active ? "outline" : "default"}
              disabled={active.isPending}
              onClick={() =>
                void run(
                  active.mutateAsync({
                    id: collection.id,
                    active: !collection.is_active,
                    expectedVersion: collection.version,
                    key: crypto.randomUUID(),
                  }),
                )
              }
            >
              {collection.is_active ? t("deactivate") : t("activate")}
            </Button>
          </div>
        </div>
        {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
        {mode === "items" ? <ItemsEditor collection={collection} max={max} /> : null}
      </Card>
    </li>
  );
}

export function CollectionsPanel() {
  const t = useTranslations("adminCms");
  const q = useCmsHome();
  const showSkeleton = useDelayed(q.isPending);
  const [adding, setAdding] = useState(false);
  if (q.isError)
    return (
      <EmptyState
        role="alert"
        title={t(q.error.message === "forbidden" ? "forbidden" : "errorTitle")}
        action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
      />
    );
  if (q.isPending) return showSkeleton ? <Skeleton className="h-24 w-full" /> : null;
  const cols = q.data.collections;
  const ids = cols.map((c) => c.id);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("collections.intro")}</p>
      {adding ? (
        <TitleForm collection={null} onDone={() => setAdding(false)} />
      ) : (
        <Button onClick={() => setAdding(true)}>{t("collections.add")}</Button>
      )}
      {cols.length === 0 ? (
        <EmptyState title={t("collections.empty")} />
      ) : (
        <ul className="space-y-3">
          {cols.map((c, i) => (
            <CollectionRow
              key={c.id}
              collection={c}
              index={i}
              ids={ids}
              max={q.data.limits.collection_max_items}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
