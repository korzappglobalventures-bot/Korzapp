/** State returned by the submit-grievance Server Action to `useActionState`. */
export type SubmitGrievanceState =
  | { status: "idle" }
  | { status: "error"; code: string; seq: number }
  | {
      status: "ok";
      grievanceNo: string;
      acknowledgeDueAt: string;
      resolveDueAt: string;
      seq: number;
    };

/** One grievance's status, exactly the shape `api.grievance_status` returns: status and dates only. */
export type GrievanceStatusResult = {
  grievanceNo: string;
  status: string;
  receivedAt: string;
  acknowledgeDueAt: string;
  acknowledgedAt: string | null;
  resolveDueAt: string;
  resolvedAt: string | null;
};

/** State returned by the check-grievance-status Server Action to `useActionState`. */
export type GrievanceStatusState =
  | { status: "idle" }
  | { status: "error"; code: string; seq: number }
  | { status: "ok"; result: GrievanceStatusResult; seq: number };
