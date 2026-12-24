"use client";

import { Button, Card, choiceControlClassName, FormMessage } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { saveNotificationPrefs } from "./actions";
import { CHANNELS, type Channel, type PrefsState, type PrefsView } from "./types";

const IDLE: PrefsState = { status: "idle" };
type Row = { channel: Channel; on: boolean };

/** The saved order first (ticked), then the channels that are not used (unticked). */
export function initialRows(view: PrefsView): Row[] {
  const used = view.channels.map((channel) => ({ channel, on: true }));
  const rest = CHANNELS.filter((c) => !view.channels.includes(c)).map((channel) => ({
    channel,
    on: false,
  }));
  return [...used, ...rest];
}

export function errorKey(code: string): "atLeastOne" | "network" | "generic" {
  if (code === "invalid_input") return "atLeastOne";
  if (code === "network") return "network";
  return "generic";
}

export function NotificationPrefsCard({ view }: { view: PrefsView }) {
  const t = useTranslations("notifyPrefs");
  const [rows, setRows] = useState<Row[]>(() => initialRows(view));
  const [state, action, pending] = useActionState(saveNotificationPrefs, IDLE);
  // Email messages are not sent today (no email provider), so the Email row says so instead of offering it.
  const usable = (c: Channel) => (c === "email" ? false : view.hasPhone);
  const hint = (c: Channel) =>
    usable(c)
      ? null
      : c === "email"
        ? view.hasEmail
          ? t("emailUnavailable")
          : t("needEmail")
        : t("needPhone");
  const move = (i: number, d: -1 | 1) =>
    setRows((r) => {
      const j = i + d;
      if (j < 0 || j >= r.length) return r;
      const next = [...r];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const toggle = (i: number) =>
    setRows((r) => r.map((x, k) => (k === i ? { ...x, on: !x.on } : x)));
  const chosen = rows.filter((r) => r.on);

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-lg font-semibold">{t("heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      <form action={action} className="flex flex-col gap-3">
        <ol className="flex flex-col">
          {rows.map((r, i) => {
            const name = t(`channel.${r.channel}`);
            const why = hint(r.channel);
            return (
              <li
                key={r.channel}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0"
              >
                <label className="flex min-h-11 items-center gap-3">
                  <input
                    type="checkbox"
                    className={choiceControlClassName}
                    checked={r.on}
                    // A channel that cannot be used can be unticked but not ticked.
                    disabled={!r.on && !usable(r.channel)}
                    onChange={() => toggle(i)}
                    aria-label={t("use", { channel: name })}
                  />
                  <span className="flex flex-col">
                    <span className="font-medium">{name}</span>
                    {why ? <span className="text-sm text-muted-foreground">{why}</span> : null}
                    {r.on ? (
                      <span className="text-sm text-muted-foreground">
                        {t("position", { n: chosen.indexOf(r) + 1, total: chosen.length })}
                      </span>
                    ) : null}
                  </span>
                </label>
                <span className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    aria-label={t("moveUp", { channel: name })}
                  >
                    ↑
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={i === rows.length - 1}
                    onClick={() => move(i, 1)}
                    aria-label={t("moveDown", { channel: name })}
                  >
                    ↓
                  </Button>
                </span>
              </li>
            );
          })}
        </ol>
        {chosen.map((r) => (
          <input key={r.channel} type="hidden" name="channel" value={r.channel} />
        ))}
        <p className="text-sm text-muted-foreground">{t("savedNote")}</p>
        {/* The result sits beside the button that was pressed (wave 1 T1). */}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={pending} disabled={chosen.length === 0}>
            {pending ? t("saving") : t("save")}
          </Button>
          <FormMessage tone={state.status === "ok" ? "success" : "error"}>
            {chosen.length === 0
              ? t("errors.atLeastOne")
              : state.status === "error"
                ? t(`errors.${errorKey(state.code)}`)
                : state.status === "ok"
                  ? t("saved")
                  : null}
          </FormMessage>
        </div>
      </form>
      <p className="text-sm text-muted-foreground">{t("marketing")}</p>
    </Card>
  );
}
