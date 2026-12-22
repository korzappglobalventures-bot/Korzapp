"use client";

import { Skeleton } from "@korza/ui";
import { lazy, Suspense, type ReactNode } from "react";

// The review and Q&A forms load on first use (review-forms.tsx is one chunk for all of them), so
// none is in the product page's first load (docs/05-system-design.md 8.2). A form rendered on the
// server (the ask and write forms for a signed-in buyer) keeps its server HTML while the chunk loads.
const load = () => import("./review-forms");

export const WriteReviewForm = lazy(() => load().then((m) => ({ default: m.WriteReviewForm })));
export const ReportForm = lazy(() => load().then((m) => ({ default: m.ReportForm })));
export const AskForm = lazy(() => load().then((m) => ({ default: m.AskForm })));
export const AnswerForm = lazy(() => load().then((m) => ({ default: m.AnswerForm })));
export const EditForm = lazy(() => load().then((m) => ({ default: m.EditForm })));
export const DeleteForm = lazy(() => load().then((m) => ({ default: m.DeleteForm })));

/** Holds the form's place while its code loads (a skeleton, not a spinner: DESIGN 1.8). */
export function FormSlot({ height, children }: { height: string; children: ReactNode }) {
  return <Suspense fallback={<Skeleton className={`${height} w-full`} />}>{children}</Suspense>;
}
