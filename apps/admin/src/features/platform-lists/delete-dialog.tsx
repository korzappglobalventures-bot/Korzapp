import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Field,
  FormMessage,
  Textarea,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { listErrorKey } from "./errors";

const REASON_MIN = 5;

/** A delete with a required reason (audit), shared by every list on this desk. */
export function DeleteDialog({
  title,
  onDelete,
  pending,
  error,
  onClose,
}: {
  title: string;
  onDelete: (reason: string) => Promise<unknown>;
  pending: boolean;
  error: unknown;
  onClose: () => void;
}) {
  const t = useTranslations("wave3AdminCatalog");
  const [reason, setReason] = useState("");
  const [show, setShow] = useState(false);
  const short = reason.trim().length < REASON_MIN;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("platformLists.deleteBody")}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (short) return setShow(true);
            void onDelete(reason).then(onClose, () => undefined);
          }}
        >
          <Field
            label={t("platformLists.reason")}
            error={
              show && short ? t("platformLists.reasonRequired", { min: REASON_MIN }) : undefined
            }
            required
          >
            {(c) => (
              <Textarea
                {...c}
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          {error ? (
            <FormMessage tone="error">
              {t(`platformLists.errors.${listErrorKey(error)}` as never)}
            </FormMessage>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("platformLists.cancel")}
            </Button>
            <Button type="submit" variant="destructive" loading={pending}>
              {t("platformLists.delete")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
