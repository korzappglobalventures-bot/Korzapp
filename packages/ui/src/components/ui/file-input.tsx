"use client";

import { Paperclip } from "lucide-react";
import { useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { cn } from "../../lib/cn";
import { buttonVariants } from "./button";

export interface FileInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "size" | "value" | "children"
> {
  /** Words on the button, e.g. "Choose photo", "Upload PDF". Required: there is no browser default text. */
  buttonLabel: string;
  /** Shown beside the button before a file is chosen, e.g. "No file chosen yet". Optional. */
  noFileLabel?: ReactNode;
  /**
   * The chosen file name to show, when the caller owns it (e.g. after an upload, or "" after a reset). When left
   * undefined the component shows the names of the files the person picked.
   */
  fileName?: string | undefined;
  /** Words for several files, e.g. (n) => `${n} files chosen`. Defaults to the names joined by commas. */
  formatChosen?: (files: readonly File[]) => string;
  /** Called with the picked files (empty when the picker is cancelled). `onChange` still fires too. */
  onFilesChange?: (files: File[]) => void;
  /** Button height: "default" (44 px or the app's --target-min) or "lg" (48 px). */
  size?: "default" | "lg";
  /** Classes for the row. */
  className?: string;
  ref?: Ref<HTMLInputElement> | undefined;
}

/**
 * One file picker for every upload (docs/DESIGN.md 3.6, 3.8): an outline button with the app's words, the chosen
 * file name beside it, no native "No file chosen" text. The native input is hidden and opened by the button;
 * `id` and `aria-describedby` from Field go on the button, so the Field label names it and the hint and error are
 * read with it; Field's `aria-invalid` becomes `data-invalid` on the button (red border, and focusFirstInvalid finds
 * it), because a button cannot carry aria-invalid. Pass `capture="environment"` for a camera-first photo.
 *
 * @example <Field label="PAN card" hint="JPG or PDF, up to 5 MB">{(c) => <FileInput {...c} buttonLabel="Choose file" accept="image/*,application/pdf" onFilesChange={setFiles} />}</Field>
 */
export function FileInput({
  buttonLabel,
  noFileLabel,
  fileName,
  formatChosen,
  onFilesChange,
  onChange,
  size = "default",
  className,
  id,
  disabled,
  ref,
  "aria-describedby": describedByProp,
  "aria-invalid": ariaInvalid,
  "aria-label": ariaLabel,
  ...inputProps
}: FileInputProps) {
  const autoId = useId();
  const buttonId = id ?? autoId;
  const nameId = `${buttonId}-chosen`;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [picked, setPicked] = useState<string>("");
  const shown = fileName ?? picked;
  const describedBy = [describedByProp, nameId].filter(Boolean).join(" ");

  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", className)}>
      <input
        {...inputProps}
        ref={(el) => {
          inputRef.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        type="file"
        hidden
        tabIndex={-1}
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          setPicked(
            files.length === 0
              ? ""
              : formatChosen
                ? formatChosen(files)
                : files.map((f) => f.name).join(", "),
          );
          onFilesChange?.(files);
          onChange?.(event);
        }}
      />
      <button
        id={buttonId}
        type="button"
        disabled={disabled}
        aria-describedby={describedBy}
        data-invalid={ariaInvalid ? "true" : undefined}
        aria-label={ariaLabel}
        onClick={() => inputRef.current?.click()}
        className={cn(
          buttonVariants({ variant: "outline", size: size === "lg" ? "lg" : "default" }),
          "data-[invalid=true]:border-destructive",
        )}
      >
        <Paperclip aria-hidden="true" className="size-4" />
        {buttonLabel}
      </button>
      <span
        id={nameId}
        aria-live="polite"
        className={cn(
          "min-w-0 text-sm break-all",
          shown ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {shown || noFileLabel || null}
      </span>
    </div>
  );
}
