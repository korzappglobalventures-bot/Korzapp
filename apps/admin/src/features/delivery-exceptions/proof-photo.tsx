import { Alert, Button } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { supabase } from "../../lib/supabase";

/** Short-lived signed URL from the delivery-proof-url Edge Function (migration 0242): the database decides who may view, and audits it. */
export async function fetchProofUrl(shipmentId: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke("delivery-proof-url", {
    body: { shipment_id: shipmentId },
  });
  const url = (data as { url?: unknown } | null)?.url;
  if (error || typeof url !== "string") throw new Error("view_failed");
  return url;
}

/** "View photo": asks for a fresh link only when pressed (the link lives about a minute), shows the picture in the page. */
export function ProofPhoto({ shipmentId }: { shipmentId: string }) {
  const t = useTranslations("adminWave3Ops");
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");

  const open = async () => {
    setState("loading");
    try {
      setUrl(await fetchProofUrl(shipmentId));
      setState("idle");
    } catch {
      setUrl(null);
      setState("failed");
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={state === "loading"} onClick={() => void open()}>
          {state === "loading"
            ? t("deliveryProof.loading")
            : url
              ? t("deliveryProof.reload")
              : t("deliveryProof.view")}
        </Button>
        {url ? (
          <Button variant="ghost" onClick={() => setUrl(null)}>
            {t("deliveryProof.hide")}
          </Button>
        ) : null}
      </div>
      {state === "failed" ? <Alert variant="error">{t("deliveryProof.failed")}</Alert> : null}
      {url ? (
        <img
          src={url}
          alt={t("deliveryProof.alt")}
          className="max-h-96 w-full max-w-md rounded-md border border-border object-contain"
        />
      ) : null}
    </div>
  );
}
