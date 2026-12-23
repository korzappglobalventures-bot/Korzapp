import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Input,
  Skeleton,
  StatusChip,
  Textarea,
  formatDateTime,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import {
  useFlagHistory,
  useFlags,
  useSellerSearch,
  useSellerSwitches,
  useSetFlag,
  useSetSellerSwitch,
} from "./hooks";
import { BANNER_MAX, FLAG_IDS, checkBanner, knownFlags, mapFlagsError } from "./model";
import { SELLER_SWITCHES, type Flag, type SellerSwitch } from "./schema";

const REASON_MAX = 500;

function ErrorLine({ error }: { error: unknown }) {
  const t = useTranslations("adminFlags");
  if (!error) return null;
  return <Alert variant="error">{t(`errors.${mapFlagsError(error)}`)}</Alert>;
}

/**
 * One dialog for every change: a reason is always required (it is kept in the audit trail); the banner also asks for
 * its text. The confirm button names the act ("Stop checkout"); stopping something is red (wave 1 T2).
 */
function ChangeDialog({
  title,
  body,
  confirmLabel,
  destructive,
  withText,
  initialText,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  destructive: boolean;
  withText?: boolean;
  initialText?: { en: string; hi: string };
  busy: boolean;
  error?: unknown;
  onCancel: () => void;
  onConfirm: (reason: string, text: { en: string; hi: string }) => void;
}) {
  const t = useTranslations("adminFlags");
  const [reason, setReason] = useState("");
  const [en, setEn] = useState(initialText?.en ?? "");
  const [hi, setHi] = useState(initialText?.hi ?? "");
  const [showErrors, setShowErrors] = useState(false);
  const bannerCheck = withText ? checkBanner(en, hi) : "ok";
  const reasonBad = reason.trim() === "";

  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => (!next ? onCancel() : undefined)}
      title={title}
      description={body}
      confirmLabel={confirmLabel}
      cancelLabel={t("cancel")}
      tone={destructive ? "destructive" : "default"}
      pending={busy}
      error={error ? t(`errors.${mapFlagsError(error)}`) : null}
      onConfirm={() => {
        if (reasonBad || bannerCheck !== "ok") {
          setShowErrors(true);
          return;
        }
        onConfirm(reason.trim(), { en: en.trim(), hi: hi.trim() });
      }}
    >
      {withText ? (
        <>
          <Field
            label={t("banner.enLabel")}
            hint={t("banner.hint", { max: BANNER_MAX })}
            error={
              showErrors && bannerCheck !== "ok"
                ? t(`banner.${bannerCheck}`, { max: BANNER_MAX })
                : undefined
            }
            required
          >
            {(c) => (
              <Textarea
                {...c}
                value={en}
                maxLength={BANNER_MAX + 20}
                onChange={(e) => setEn(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("banner.hiLabel")} hint={t("banner.hiHint")}>
            {(c) => (
              <Textarea
                {...c}
                value={hi}
                maxLength={BANNER_MAX + 20}
                onChange={(e) => setHi(e.target.value)}
              />
            )}
          </Field>
        </>
      ) : null}
      <Field
        label={t("reasonLabel")}
        hint={t("reasonHint")}
        error={showErrors && reasonBad ? t("reasonRequired") : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

/**
 * The switch's state: the normal state reads as healthy (green check), a stopped one as stopped (red). A switch
 * that is ON means something is stopped, so the colours follow the meaning, not the boolean (admin-platform-12).
 * The banner is not a stop: showing a notice is the success look, no notice the neutral one.
 */
function SwitchChip({ id, enabled, label }: { id: string; enabled: boolean; label: string }) {
  if (id === "banner")
    return (
      <StatusChip machine="feature_flag" status={enabled ? "enabled" : "disabled"} label={label} />
    );
  // staff_membership "suspended" is the shared red "stopped" look (Ban icon); feature_flag "enabled" the green check.
  return enabled ? (
    <StatusChip machine="staff_membership" status="suspended" label={label} />
  ) : (
    <StatusChip machine="feature_flag" status="enabled" label={label} />
  );
}

function History({ historyKey }: { historyKey: string }) {
  const t = useTranslations("adminFlags");
  const locale = useLocale() as "en" | "hi";
  const q = useFlagHistory(historyKey, true);
  if (q.isLoading) return <Skeleton className="h-10 w-full" />;
  if (q.isError) return <ErrorLine error={q.error} />;
  const items = q.data?.items ?? [];
  if (items.length === 0)
    return <p className="text-sm text-muted-foreground">{t("history.empty")}</p>;
  return (
    <ul className="space-y-1 text-sm">
      {items.map((h) => {
        const on = h.after?.enabled ?? h.after?.applied;
        return (
          <li key={h.id} className="rounded-md border border-border p-2">
            <span className="tabular-nums text-muted-foreground">
              {formatDateTime(h.at, locale)}
            </span>
            {" · "}
            <span className="font-medium">{on ? t("history.applied") : t("history.lifted")}</span>
            {" · "}
            <span>{h.by_me ? t("history.you") : t("history.colleague")}</span>
            {h.reason ? <p className="text-muted-foreground">{h.reason}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}

function FlagRow({ flag }: { flag: Flag }) {
  const t = useTranslations("adminFlags");
  const locale = useLocale() as "en" | "hi";
  const id = FLAG_IDS[flag.key]!;
  const isBanner = id === "banner";
  const setFlag = useSetFlag();
  const [dialog, setDialog] = useState<null | "toggle" | "edit">(null);
  const [showHistory, setShowHistory] = useState(false);
  const nextEnabled = dialog === "edit" ? true : !flag.enabled;
  const run = (reason: string, text: { en: string; hi: string }) =>
    setFlag.mutate(
      {
        key: flag.key,
        enabled: nextEnabled,
        expectedVersion: flag.version,
        reason,
        payload:
          isBanner && nextEnabled ? { en: text.en, ...(text.hi ? { hi: text.hi } : {}) } : null,
      },
      { onSuccess: () => setDialog(null) },
    );
  const name = t(`flags.${id}.name`);
  // Stopping something (turning a kill switch on) is the destructive act; resuming, editing or a notice is not.
  const stopping = dialog === "toggle" && !flag.enabled && !isBanner;

  return (
    <div role="group" aria-label={name} className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h3 className="text-base font-medium">{name}</h3>
          <p className="text-sm text-muted-foreground">{t(`flags.${id}.body`)}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {flag.updated_at
              ? t("lastChange", {
                  when: formatDateTime(flag.updated_at, locale),
                  who: flag.changed_by_me ? t("history.you") : t("history.colleague"),
                })
              : t("neverChanged")}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <SwitchChip
            id={id}
            enabled={flag.enabled}
            label={t(`flags.${id}.${flag.enabled ? "stateOn" : "stateOff"}`)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            {isBanner && flag.enabled ? (
              <Button variant="outline" onClick={() => setDialog("edit")}>
                {t("banner.edit")}
              </Button>
            ) : null}
            {/* Every switch action is an outline trigger: the act is confirmed (red for a stop) in the dialog. */}
            <Button
              variant="outline"
              onClick={() => {
                setFlag.reset();
                setDialog("toggle");
              }}
            >
              {t(`flags.${id}.${flag.enabled ? "actionOff" : "actionOn"}`)}
            </Button>
          </div>
        </div>
      </div>
      {isBanner && flag.enabled && flag.payload?.en ? (
        <p className="rounded-md border border-border bg-muted p-2 text-sm">{flag.payload.en}</p>
      ) : null}
      <Button variant="ghost" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
        {t(showHistory ? "history.hide" : "history.show")}
      </Button>
      {showHistory ? <History historyKey={flag.key} /> : null}
      {dialog ? (
        <ChangeDialog
          title={
            dialog === "edit"
              ? t("banner.edit")
              : t(`flags.${id}.${flag.enabled ? "confirmOffTitle" : "confirmOnTitle"}`)
          }
          body={
            dialog === "edit"
              ? t("banner.editBody")
              : t(`flags.${id}.${flag.enabled ? "confirmOffBody" : "confirmOnBody"}`)
          }
          confirmLabel={
            dialog === "edit"
              ? t("banner.save")
              : t(`flags.${id}.${flag.enabled ? "actionOff" : "actionOn"}`)
          }
          destructive={stopping}
          withText={isBanner && nextEnabled}
          initialText={{ en: flag.payload?.en ?? "", hi: flag.payload?.hi ?? "" }}
          busy={setFlag.isPending}
          error={setFlag.error}
          onCancel={() => setDialog(null)}
          onConfirm={run}
        />
      ) : null}
    </div>
  );
}

function SellerSwitchPanel({ sw }: { sw: SellerSwitch }) {
  const t = useTranslations("adminFlags");
  const locale = useLocale() as "en" | "hi";
  const list = useSellerSwitches(sw);
  const set = useSetSellerSwitch();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [reason, setReason] = useState("");
  const [lifting, setLifting] = useState<{ id: string; name: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const search = useSellerSearch(picked ? "" : q);

  // The inline form only checks the shop and the reason; the stop itself is confirmed in a red dialog (wave 1 T2).
  const askToApply = () => {
    if (!picked || reason.trim() === "") {
      setShowErrors(true);
      return;
    }
    set.reset();
    setConfirming(true);
  };
  const apply = () => {
    if (!picked) return;
    set.mutate(
      { switch: sw, sellerId: picked.id, on: true, reason: reason.trim() },
      {
        onSuccess: () => {
          setConfirming(false);
          setPicked(null);
          setQ("");
          setReason("");
          setShowErrors(false);
        },
      },
    );
  };

  return (
    <div role="group" aria-label={t(`sellerSwitch.${sw}.name`)} className="space-y-3">
      <div>
        <h3 className="text-base font-medium">{t(`sellerSwitch.${sw}.name`)}</h3>
        <p className="text-sm text-muted-foreground">{t(`sellerSwitch.${sw}.body`)}</p>
      </div>
      {list.isLoading ? <Skeleton className="h-10 w-full" /> : null}
      {list.isError ? (
        <DeskQueryError
          error={list.error}
          title={t("sellerSwitch.loadError")}
          headingLevel={3}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : null}
      {list.data && list.data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("sellerSwitch.none")}</p>
      ) : null}
      <ul className="space-y-2">
        {(list.data?.items ?? []).map((s) => (
          <li
            key={s.seller_id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2"
          >
            <div className="min-w-0">
              <p className="font-medium">{s.seller_name}</p>
              <p className="text-sm text-muted-foreground">
                {s.reason} · <span className="tabular-nums">{formatDateTime(s.since, locale)}</span>
              </p>
            </div>
            <Button
              variant="outline"
              onClick={() => {
                set.reset();
                setLifting({ id: s.seller_id, name: s.seller_name });
              }}
            >
              {t("sellerSwitch.lift")}
            </Button>
          </li>
        ))}
      </ul>
      <div className="space-y-2 rounded-md border border-border p-3">
        <Field label={t("sellerSwitch.shopLabel")} hint={t("sellerSwitch.shopHint")}>
          {(c) => (
            <Input
              {...c}
              value={picked ? picked.name : q}
              readOnly={Boolean(picked)}
              onChange={(e) => setQ(e.target.value)}
            />
          )}
        </Field>
        {picked ? (
          <Button variant="ghost" onClick={() => setPicked(null)}>
            {t("sellerSwitch.change")}
          </Button>
        ) : (
          <ul className="space-y-1">
            {(search.data?.items ?? []).map((s) => (
              <li key={s.seller_id}>
                <Button
                  variant="outline"
                  onClick={() => setPicked({ id: s.seller_id, name: s.display_name })}
                >
                  {s.display_name}
                  {s.city ? ` · ${s.city}` : ""}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Field
          label={t("reasonLabel")}
          hint={t("reasonHint")}
          error={
            showErrors && reason.trim() === ""
              ? t("reasonRequired")
              : showErrors && !picked
                ? t("sellerSwitch.pickShop")
                : undefined
          }
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={reason}
              maxLength={REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
        <Button variant="outline" disabled={set.isPending} onClick={askToApply}>
          {t("sellerSwitch.apply")}
        </Button>
      </div>
      <Button variant="ghost" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
        {t(showHistory ? "history.hide" : "history.show")}
      </Button>
      {showHistory ? <History historyKey={`seller_switch:${sw}`} /> : null}
      {lifting ? (
        <ChangeDialog
          title={t("sellerSwitch.liftTitle", { shop: lifting.name })}
          body={t(`sellerSwitch.${sw}.liftBody`)}
          confirmLabel={t("sellerSwitch.lift")}
          destructive={false}
          busy={set.isPending}
          error={set.error}
          onCancel={() => setLifting(null)}
          onConfirm={(r) =>
            set.mutate(
              { switch: sw, sellerId: lifting.id, on: false, reason: r },
              { onSuccess: () => setLifting(null) },
            )
          }
        />
      ) : null}
      {confirming && picked ? (
        <ConfirmDialog
          open
          onOpenChange={(next) => (!next ? setConfirming(false) : undefined)}
          title={t("sellerSwitch.applyTitle", { shop: picked.name })}
          description={t(`sellerSwitch.${sw}.applyBody`)}
          confirmLabel={t("sellerSwitch.apply")}
          cancelLabel={t("cancel")}
          tone="destructive"
          pending={set.isPending}
          error={set.error ? t(`errors.${mapFlagsError(set.error)}`) : null}
          onConfirm={apply}
        />
      ) : null}
    </div>
  );
}

export function FlagsView() {
  const t = useTranslations("adminFlags");
  const flags = useFlags();
  if (flags.isLoading) return <Skeleton className="h-96 w-full" />;
  if (flags.isError)
    return (
      <DeskQueryError
        error={flags.error}
        title={t("loadError")}
        onRetry={() => void flags.refetch()}
        retrying={flags.isFetching}
      />
    );
  return (
    <div className="space-y-6">
      <section aria-labelledby="flags-switches" className="space-y-3">
        <h2 id="flags-switches" className="text-lg font-semibold">
          {t("sectionSwitches")}
        </h2>
        {knownFlags(flags.data?.flags ?? []).map((f) => (
          <Card key={f.key} className="p-4">
            <FlagRow flag={f} />
          </Card>
        ))}
      </section>
      <section aria-labelledby="flags-shops" className="space-y-3">
        <h2 id="flags-shops" className="text-lg font-semibold">
          {t("sectionShops")}
        </h2>
        {SELLER_SWITCHES.map((sw) => (
          <Card key={sw} className="p-4">
            <SellerSwitchPanel sw={sw} />
          </Card>
        ))}
      </section>
    </div>
  );
}
