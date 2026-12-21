"use client";

import { Button, Field, inputClassName } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { ActionMessage } from "../cart/action-message";
import { answerQuestion, askQuestion, loadMoreQuestions } from "./actions";
import { LIMITS, formatDate } from "./core";
import type { Cursor, QuestionItem, WriteState } from "./types";

function errorKey(code: string): string {
  return ["invalid_input", "not_found"].includes(code) ? `qa.errors.${code}` : "qa.errors.generic";
}

function AskForm({
  productId,
  signedIn,
  loginHref,
}: {
  productId: string;
  signedIn: boolean;
  loginHref: string;
}) {
  const t = useTranslations("reviews");
  const [state, submit, pending] = useActionState<WriteState, FormData>(askQuestion, {
    status: "idle",
  });
  if (!signedIn || state.status === "signed_out") {
    return (
      <p>
        <Link
          href={loginHref}
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {t("qa.askSignIn")}
        </Link>
      </p>
    );
  }
  if (state.status === "ok")
    return <ActionMessage variant="success">{t("qa.askSuccess")}</ActionMessage>;
  return (
    <form action={submit} className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={productId} />
      <Field label={t("qa.askLabel")} hint={t("qa.askHint")} required>
        {(c) => (
          <textarea
            {...c}
            name="body"
            required
            minLength={LIMITS.questionMin}
            maxLength={LIMITS.questionMax}
            rows={3}
            className={`${inputClassName} h-auto min-h-20 py-2`}
          />
        )}
      </Field>
      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(errorKey(state.code))}
        </ActionMessage>
      ) : null}
      <div>
        <Button type="submit" loading={pending}>
          {t("qa.askSubmit")}
        </Button>
      </div>
    </form>
  );
}

function AnswerForm({
  questionId,
  signedIn,
  loginHref,
}: {
  questionId: string;
  signedIn: boolean;
  loginHref: string;
}) {
  const t = useTranslations("reviews");
  const [open, setOpen] = useState(false);
  const [state, submit, pending] = useActionState<WriteState, FormData>(answerQuestion, {
    status: "idle",
  });
  if (state.status === "ok")
    return <ActionMessage variant="success">{t("qa.answerSuccess")}</ActionMessage>;
  if (!open) {
    return (
      <div>
        <Button type="button" variant="link" aria-expanded={false} onClick={() => setOpen(true)}>
          {t("qa.answerToggle")}
        </Button>
      </div>
    );
  }
  if (!signedIn || state.status === "signed_out") {
    return (
      <p>
        <Link href={loginHref} className="underline underline-offset-4">
          {t("qa.answerSignIn")}
        </Link>
      </p>
    );
  }
  return (
    <form action={submit} className="flex flex-col gap-3">
      <input type="hidden" name="questionId" value={questionId} />
      <Field label={t("qa.answerLabel")} required>
        {(c) => (
          <textarea
            {...c}
            name="body"
            required
            minLength={LIMITS.answerMin}
            maxLength={LIMITS.answerMax}
            rows={3}
            className={`${inputClassName} h-auto min-h-20 py-2`}
          />
        )}
      </Field>
      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(errorKey(state.code))}
        </ActionMessage>
      ) : null}
      <div>
        <Button type="submit" loading={pending}>
          {t("qa.answerSubmit")}
        </Button>
      </div>
    </form>
  );
}

/** Published questions with their published answers, an ask form, and a "Show more" button. */
export function Questions({
  productId,
  locale,
  signedIn,
  loginHref,
  initialItems,
  initialNext,
}: {
  productId: string;
  locale: string;
  signedIn: boolean;
  loginHref: string;
  initialItems: QuestionItem[];
  initialNext: Cursor | null;
}) {
  const t = useTranslations("reviews");
  const [items, setItems] = useState(initialItems);
  const [next, setNext] = useState(initialNext);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  function more() {
    if (!next) return;
    setFailed(false);
    startTransition(async () => {
      const res = await loadMoreQuestions(productId, next);
      if (res.status !== "ok") {
        setFailed(true);
        return;
      }
      setItems((cur) => [...cur, ...res.items.filter((q) => !cur.some((c) => c.id === q.id))]);
      setNext(res.next);
    });
  }

  return (
    <div className="flex flex-col gap-6">
      {items.length === 0 ? <p className="text-muted-foreground">{t("qa.none")}</p> : null}
      <ul className="flex flex-col gap-4" aria-label={t("qa.heading")}>
        {items.map((q) => (
          <li key={q.id} className="flex flex-col gap-3 rounded-2xl border border-border p-4">
            <div>
              <p className="font-semibold">
                <span className="sr-only">{t("qa.question")}: </span>
                {q.body}
              </p>
              <p className="text-sm text-muted-foreground">
                {q.asker ? `${t("qa.askedBy", { name: q.asker })} · ` : ""}
                {formatDate(q.createdAt, locale)}
              </p>
            </div>
            {q.answers.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("qa.noAnswer")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {q.answers.map((a) => (
                  <li
                    key={a.id}
                    className="rounded-xl border-l-4 border-primary bg-secondary p-3 text-sm"
                  >
                    <p className="font-semibold">{t(`qa.answerBy.${a.answererType}`)}</p>
                    <p className="whitespace-pre-line">{a.body}</p>
                  </li>
                ))}
              </ul>
            )}
            <AnswerForm questionId={q.id} signedIn={signedIn} loginHref={loginHref} />
          </li>
        ))}
      </ul>
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {t("qa.loadError")}
        </p>
      ) : null}
      {next ? (
        <div>
          <Button type="button" variant="outline" loading={pending} onClick={more}>
            {t("qa.more")}
          </Button>
        </div>
      ) : null}
      <section
        aria-labelledby="ask-heading"
        className="flex flex-col gap-3 rounded-2xl border border-border p-4 lg:max-w-xl"
      >
        <h3 id="ask-heading" className="text-base font-semibold">
          {t("qa.askHeading")}
        </h3>
        <AskForm productId={productId} signedIn={signedIn} loginHref={loginHref} />
      </section>
    </div>
  );
}
