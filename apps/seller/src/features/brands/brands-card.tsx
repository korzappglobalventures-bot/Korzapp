import { Alert, Button, Card, Input } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { useSellerId } from "../products/hooks";
import { brandNameValid, cleanBrandName } from "../products/brand-picker";
import { brandErrorKey, type MyBrand } from "./api";
import { useDeleteBrand, useMyBrands, useRenameBrand } from "./hooks";

function Row({ brand, sellerId }: { brand: MyBrand; sellerId: string }) {
  const t = useTranslations("wave3Seller");
  const rename = useRenameBrand();
  const remove = useDeleteBrand();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(brand.name);
  const [confirm, setConfirm] = useState(false);
  const err = rename.error ?? remove.error;
  const unverified = !brand.verified;
  const valid = brandNameValid(name) && cleanBrandName(name) !== brand.name;

  return (
    <li className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium [overflow-wrap:anywhere]">{brand.name}</span>
        <span className="text-sm text-muted-foreground">
          {brand.verified ? t("brands.verified") : t("brands.unverified")}
          {" · "}
          {t("brands.used", { count: brand.products })}
        </span>
      </div>
      {err ? <Alert variant="error">{t(`brands.errors.${brandErrorKey(err)}`)}</Alert> : null}
      {unverified && editing ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            rename.mutate(
              {
                sellerId,
                brandId: brand.id,
                name: cleanBrandName(name),
                idempotencyKey: crypto.randomUUID(),
              },
              { onSuccess: () => setEditing(false) },
            );
          }}
        >
          <label className="flex-1 space-y-1 text-sm">
            <span>{t("brands.newName", { name: brand.name })}</span>
            <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <Button type="submit" disabled={!valid || rename.isPending}>
            {t("brands.saveName")}
          </Button>
          <Button type="button" variant="outline" onClick={() => setEditing(false)}>
            {t("brands.cancel")}
          </Button>
        </form>
      ) : null}
      {unverified && !editing && !confirm ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              rename.reset();
              remove.reset();
              setName(brand.name);
              setEditing(true);
            }}
          >
            {t("brands.rename", { name: brand.name })}
          </Button>
          {brand.products === 0 ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                rename.reset();
                remove.reset();
                setConfirm(true);
              }}
            >
              {t("brands.delete", { name: brand.name })}
            </Button>
          ) : (
            <span className="self-center text-sm text-muted-foreground">
              {t("brands.cannotDelete")}
            </span>
          )}
        </div>
      ) : null}
      {confirm ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">{t("brands.confirmDelete", { name: brand.name })}</span>
          <Button
            type="button"
            variant="destructive"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(
                { sellerId, brandId: brand.id, idempotencyKey: crypto.randomUUID() },
                { onError: () => setConfirm(false) },
              )
            }
          >
            {t("brands.confirmYes")}
          </Button>
          <Button type="button" variant="outline" onClick={() => setConfirm(false)}>
            {t("brands.cancel")}
          </Button>
        </div>
      ) : null}
      {brand.verified ? (
        <p className="text-sm text-muted-foreground">{t("brands.verifiedNote")}</p>
      ) : null}
    </li>
  );
}

/** The shop's own brands (migration 0235): rename or delete a brand that is not verified; delete only when no product uses it. */
export function BrandsCard() {
  const t = useTranslations("wave3Seller");
  const { agentOnly, ready } = useAgentOnly();
  const sellerId = useSellerId();
  const q = useMyBrands();
  if (!ready || agentOnly || q.isError || q.isPending || !sellerId.data) return null;
  if (q.data.length === 0) return null;
  return (
    <Card className="space-y-3 p-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{t("brands.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("brands.hint")}</p>
      </div>
      <ul className="space-y-2">
        {q.data.map((b) => (
          <Row key={b.id} brand={b} sellerId={sellerId.data} />
        ))}
      </ul>
    </Card>
  );
}
