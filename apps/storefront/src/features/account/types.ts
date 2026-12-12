// Shapes shared by the account server code and its client components ("use server" files may only export async functions).

export type Profile = {
  displayName: string | null;
  email: string | null;
  phoneE164: string | null;
};

export const CONSENT_PURPOSES = [
  "marketing_sms",
  "marketing_email",
  "marketing_whatsapp",
  "marketing_push",
] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];
export type ConsentItem = { purpose: ConsentPurpose; granted: boolean };

export type ExportItem = {
  requestId: string;
  status: "requested" | "building" | "ready" | "failed" | "expired";
  requestedAt: string;
  expiresAt: string | null;
  canDownload: boolean;
};
export type ExportsView = { minIntervalHours: number; retentionDays: number; items: ExportItem[] };

export type ErasureView = {
  coolingOffDays: number;
  request: null | {
    requestId: string;
    status: "pending" | "processing" | "completed" | "cancelled";
    dueAt: string;
    waitingFor: string[];
  };
};

/** One result shape for every account Server Action. `seq` makes each result distinct for `useActionState`. */
export type ActionState =
  | { status: "idle" }
  | { status: "ok"; seq: number }
  | {
      status: "error";
      seq: number;
      code: string;
      /** invalid_input: which field (display_name | email) */
      field?: string | undefined;
      /** erasure_blocked: the reasons */
      reasons?: string[];
      /** rate_limited: when the customer may ask again (ISO) */
      retryAt?: string | undefined;
    };
