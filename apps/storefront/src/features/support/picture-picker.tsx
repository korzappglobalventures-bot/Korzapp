"use client";

import { Button, FileInput } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { MAX_TICKET_PHOTOS, PhotoError, uploadTicketPhoto } from "./photo";

/**
 * The picture picker of a ticket form (first message and reply). It keeps the chosen files; `upload()` sends them to the private bucket
 * and returns the comma-separated file ids for a hidden `attachments` field. A picture already uploaded is not uploaded again when the send is retried.
 */
export function usePicturePicker() {
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploaded = useRef(new Map<File, string>());
  /** Null when an upload failed (the error is set); otherwise the ids joined by commas ("" for none). */
  async function upload(): Promise<string | null> {
    setError(null);
    setUploading(true);
    try {
      const ids: string[] = [];
      for (const f of files) {
        let id = uploaded.current.get(f);
        if (!id) {
          id = await uploadTicketPhoto(f);
          uploaded.current.set(f, id);
        }
        ids.push(id);
      }
      return ids.join(",");
    } catch (err) {
      setError(err instanceof PhotoError ? err.code : "photo_upload");
      return null;
    } finally {
      setUploading(false);
    }
  }
  return { files, setFiles, uploading, error, upload };
}

export function PicturePicker({
  picker,
  disabled,
  labelId,
}: {
  picker: ReturnType<typeof usePicturePicker>;
  disabled: boolean;
  labelId: string;
}) {
  const w3 = useTranslations("wave3Storefront");
  const { files, setFiles, uploading, error } = picker;
  return (
    <div className="flex flex-col gap-2">
      <p className="font-medium" id={labelId}>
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
        aria-describedby={labelId}
        disabled={files.length >= MAX_TICKET_PHOTOS || uploading || disabled}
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
                disabled={uploading || disabled}
                onClick={() => setFiles((all) => all.filter((_, i) => i !== n))}
              >
                {w3("ticketPhotos.remove")}
                <span className="sr-only"> {f.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {w3(`ticketPhotos.errors.${error}`)}
        </p>
      ) : null}
    </div>
  );
}
