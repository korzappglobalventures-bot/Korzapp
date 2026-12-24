"use client";

import { useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./alert-dialog";
import { Button } from "./button";
import { FormMessage } from "./form-message";

export interface ConfirmDialogProps {
  /** A question that names the act and the thing: "Delete this product?" */
  title: ReactNode;
  /** What happens and whether it can be undone. */
  description?: ReactNode;
  /** The confirm button NAMES the act ("Delete product", "Reject application"), never "OK" or "Yes". Required. */
  confirmLabel: string;
  /** Shown on the confirm button while the action runs ("Deleting…"). Defaults to confirmLabel. */
  pendingLabel?: string | undefined;
  /** "Cancel" / "Keep product" in the app's words. */
  cancelLabel: string;
  /** "destructive" (delete, reject, stop, freeze, remove) paints the confirm button red; "default" is teal. */
  tone?: "destructive" | "default";
  /**
   * Runs on confirm. Return a promise to keep the dialog open and the button busy until it settles: it closes on
   * success and stays open on failure (show the reason through `error`). A plain handler closes an uncontrolled
   * dialog at once; with `open` controlled, the owner closes it (pass `pending` while the work runs).
   */
  onConfirm: () => void | Promise<unknown>;
  /** Busy state owned by the caller (e.g. a mutation's isPending), combined with the promise above. */
  pending?: boolean | undefined;
  /** A failure in the app's words, shown above the buttons and announced. */
  error?: ReactNode;
  /** Element that opens the dialog (rendered as the trigger). Leave out when controlling `open`. */
  trigger?: ReactNode;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  /** Extra content between the description and the buttons: a reason box, a typed confirmation. */
  children?: ReactNode;
  /** Disable confirm until the extra content is valid (e.g. a reason is typed). */
  confirmDisabled?: boolean | undefined;
}

/**
 * The one confirmation for destructive and money actions (docs/DESIGN.md 3.7, wave 1 T2), built on AlertDialog.
 * Footer order is fixed: Cancel then the act; on wide screens the act is on the right, stacked on a phone the act
 * is on top (AlertDialogFooter's flex-col-reverse). Escape and Cancel close it unless the action is running.
 *
 * @example
 * <ConfirmDialog trigger={<Button variant="destructive">Delete</Button>} title="Delete this product?"
 *   description="This cannot be undone." confirmLabel="Delete product" pendingLabel="Deleting…" cancelLabel="Keep product"
 *   tone="destructive" onConfirm={() => remove.mutateAsync(id)} error={remove.error ? t("deleteFailed") : null} />
 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  pendingLabel,
  cancelLabel,
  tone = "default",
  onConfirm,
  pending = false,
  error,
  trigger,
  open: openProp,
  onOpenChange,
  children,
  confirmDisabled = false,
}: ConfirmDialogProps) {
  const [openState, setOpenState] = useState(false);
  const [running, setRunning] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : openState;
  const busy = pending || running;

  const setOpen = (next: boolean) => {
    if (!next && busy) return; // never close while the act is running
    if (!controlled) setOpenState(next);
    onOpenChange?.(next);
  };

  const confirm = async () => {
    if (busy || confirmDisabled) return;
    const result = onConfirm();
    if (result && typeof (result as Promise<unknown>).then === "function") {
      setRunning(true);
      try {
        await result;
        setRunning(false);
        if (!controlled) setOpenState(false);
        onOpenChange?.(false);
      } catch {
        setRunning(false); // stay open; the caller shows `error`
      }
    } else if (!controlled) {
      // A plain (non-promise) handler on an uncontrolled dialog: done, close. A controlled dialog is closed by
      // its owner (e.g. in a mutation's onSuccess, with `pending` showing the busy state meanwhile).
      setOpenState(false);
      onOpenChange?.(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {trigger ? <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger> : null}
      <AlertDialogContent onEscapeKeyDown={(event) => busy && event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        {children}
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{cancelLabel}</AlertDialogCancel>
          <Button
            variant={tone === "destructive" ? "destructive" : "default"}
            loading={busy}
            disabled={confirmDisabled}
            onClick={() => void confirm()}
          >
            {busy && pendingLabel ? pendingLabel : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
