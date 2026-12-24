import { Alert, Card, Checkbox, Skeleton, formatDateTime } from "@korza/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "use-intl";
import { z } from "zod";
import { supabase } from "../../lib/supabase";

/** KYC pre-check ticks (migration 0243, DBSCHEMA C-246). Advisory: nothing here blocks approve, reject or ask for information. */
const precheckSchema = z.object({
  editable: z.boolean().nullable(),
  items: z.array(
    z.object({
      code: z.string(),
      ticked: z.boolean(),
      ticked_by_name: z.string().nullable(),
      ticked_at: z.string().nullable(),
      mine: z.boolean().nullable(),
    }),
  ),
});
export type Precheck = z.infer<typeof precheckSchema>;

class PrecheckError extends Error {}

const key = (sellerId: string) => ["kyc-precheck", sellerId] as const;

async function fetchPrecheck(sellerId: string): Promise<Precheck> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("kyc_precheck_get", { p_seller_id: sellerId });
  if (error) throw new PrecheckError(error.message);
  return precheckSchema.parse(data);
}

async function setTick(args: {
  sellerId: string;
  item: string;
  ticked: boolean;
}): Promise<Precheck> {
  const { data, error } = await supabase.schema("api").rpc("kyc_precheck_set", {
    p_seller_id: args.sellerId,
    p_item: args.item,
    p_ticked: args.ticked,
  });
  if (error) throw new PrecheckError(error.message);
  return precheckSchema.parse(data);
}

function errorKey(e: unknown): "forbidden" | "notEditable" | "network" {
  const m = e instanceof Error ? e.message : "";
  if (m === "forbidden" || m === "not_authenticated") return "forbidden";
  if (m === "invalid_state" || m === "maker_checker") return "notEditable";
  return "network";
}

export function PrecheckPanel({ sellerId }: { sellerId: string }) {
  const t = useTranslations("adminWave3Ops");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: key(sellerId),
    queryFn: () => fetchPrecheck(sellerId),
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && count < 1,
  });
  const set = useMutation({
    mutationFn: setTick,
    onSuccess: (data) => qc.setQueryData(key(sellerId), data),
    onError: () => void qc.invalidateQueries({ queryKey: key(sellerId) }),
  });

  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.isError)
    return q.error.message === "forbidden" || q.error.message === "not_found" ? null : (
      <Alert variant="error">{t("precheck.loadError")}</Alert>
    );

  const editable = q.data.editable === true;
  return (
    <Card className="space-y-2 p-4">
      <section aria-labelledby="kyc-precheck-heading" className="space-y-2">
        <h2 id="kyc-precheck-heading" className="text-base font-semibold">
          {t("precheck.heading")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("precheck.advisory")}</p>
        {!editable ? (
          <p className="text-sm text-muted-foreground">{t("precheck.readOnly")}</p>
        ) : null}
        <ul className="space-y-1">
          {q.data.items.map((i) => (
            <li key={i.code}>
              <Checkbox
                label={t(`precheck.items.${i.code}`)}
                hint={
                  i.ticked && i.ticked_at
                    ? t("precheck.tickedBy", {
                        name: i.ticked_by_name ?? "-",
                        when: formatDateTime(i.ticked_at, locale),
                      })
                    : undefined
                }
                checked={i.ticked}
                disabled={!editable || set.isPending}
                onChange={(e) => set.mutate({ sellerId, item: i.code, ticked: e.target.checked })}
              />
            </li>
          ))}
        </ul>
        {set.isError ? (
          <Alert variant="error">{t(`precheck.errors.${errorKey(set.error)}`)}</Alert>
        ) : null}
      </section>
    </Card>
  );
}
