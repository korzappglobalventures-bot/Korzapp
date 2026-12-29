import type { ReturnsT } from "./returns-t";
import { DestinationForm } from "./destination-form";
import type { RefundDestination } from "./destination";

/**
 * The "Where to send your refund" section of a cash-on-delivery return. A prepaid return, a closed one, or a failed read shows nothing
 * (the refund goes back where it came from). Before the check passed it says only what will happen next; no money is promised.
 */
export function RefundDestinationPanel({
  returnId,
  d,
  t,
}: {
  returnId: string;
  d: RefundDestination | null;
  t: ReturnsT;
}) {
  if (!d || !d.applies || d.state === "closed") return null;
  return (
    <section
      aria-labelledby="ret-destination"
      className="flex flex-col gap-2"
      data-testid="return-destination"
    >
      <h2 id="ret-destination" className="text-lg font-semibold">
        {t("destination.heading")}
      </h2>
      {d.state === "not_yet" ? (
        <p className="text-sm text-muted-foreground">{t("destination.notYet")}</p>
      ) : (
        <>
          {d.state === "needed" ? (
            <p className="text-sm text-muted-foreground">{t("destination.intro")}</p>
          ) : null}
          <DestinationForm returnId={returnId} d={d} />
        </>
      )}
    </section>
  );
}
