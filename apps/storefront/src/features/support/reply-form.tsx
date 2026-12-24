"use client";

import { Button, Field, FileInput, FormMessage, Textarea } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useActionState, useRef, useState } from "react";
import { replyToTicket } from "./actions";
import { MAX_TICKET_PHOTOS, PhotoError, uploadTicketPhoto } from "./photo";
import type { SupportActionState } from "./types";

const KNOWN_ERRORS = ["invalid_input", "not_found", "ticket_closed", "network"];
function errorKey(code: string): string {
  return KNOWN_ERRORS.includes(code) ? `errors.${code}` : "errors.generic";
}

/** The reply box under a ticket thread. Re-keyed on each success so the box clears. */
export function ReplyForm({ ticketId }: { ticketId: string }) {
  const t = useTranslations("support");
  const w3 = useTranslations("wave3Storefront");
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  // Pictures already uploaded stay uploaded when the send is retried (File -> file uuid).
  const uploaded = useRef(new Map<File, string>());
  const [state, submit, pending] = useActionState<SupportActionState, FormData>(replyToTicket, {
    status: "idle",
  });
  // Upload the chosen pictures first (in the browser, to the private bucket), then send the reply with their ids.
  async function send(fd: FormData) {
    setPhotoError(null);
    try {
      setUploading(true);
      const ids: string[] = [];
      for (const f of files) {
        let id = uploaded.current.get(f);
        if (!id) {
          id = await uploadTicketPhoto(f);
          uploaded.current.set(f, id);
        }
        ids.push(id);
      }
      fd.set("attachments", ids.join(","));
    } catch (err) {
      setPhotoError(err instanceof PhotoError ? err.code : "photo_upload");
      return;
    } finally {
      setUploading(false);
    }
    setFiles([]);
    submit(fd);
  }
  return (
    <form
      key={state.status === "ok" ? state.seq : "form"}
      action={send}
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="ticketId" value={ticketId} />
      <Field label={t("thread.replyLabel")} required>
        {(c) => (
          <Textarea {...c} name="body" maxLength={8000} required rows={4} className="min-h-24" />
        )}
      </Field>
      <div className="flex flex-col gap-2">
        <p className="font-medium" id="reply-pictures">
          {w3("ticketPhotos.label")}
        </p>
        <p className="text-sm text-muted-foreground">
          {w3("ticketPhotos.hint", { max: MAX_TICKET_PHOTOS })}
        </p>
        <FileInput
          accept="image/*"
          multiple
          buttonLabel={w3("ticketPhotos.choose")}
          fileName=""
          aria-describedby="reply-pictures"
          disabled={files.length >= MAX_TICKET_PHOTOS || uploading || pending}
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            setFiles((all) => [...all, ...picked].slice(0, MAX_TICKET_PHOTOS));
            e.target.value = "";
          }}
        />
        {files.length > 0 ? (
          <ul className="flex flex-col gap-1 text-sm">
            {files.map((f, n) => (
              <li
                key={`${f.name}-${n}`}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span className="break-all">{f.name}</span>
                <Button
                  variant="outline"
                  disabled={uploading || pending}
                  onClick={() => setFiles((all) => all.filter((_, i) => i !== n))}
                >
                  {w3("ticketPhotos.remove")}
                  <span className="sr-only"> {f.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {photoError ? (
          <p role="alert" className="text-sm text-destructive">
            {w3(`ticketPhotos.errors.${photoError}`)}
          </p>
        ) : null}
      </div>
      <p className="sr-only" role="status">
        {uploading ? w3("ticketPhotos.uploading") : pending ? t("thread.sending") : ""}
      </p>
      {/* The result sits beside the button that was pressed (wave 1 T1). */}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending || uploading}>
          {t("thread.send")}
        </Button>
        <FormMessage
          key={state.status === "idle" ? 0 : state.seq}
          tone={state.status === "ok" ? "success" : "error"}
        >
          {state.status === "error"
            ? t(errorKey(state.code))
            : state.status === "ok"
              ? t("thread.sent")
              : null}
        </FormMessage>
      </div>
    </form>
  );
}
