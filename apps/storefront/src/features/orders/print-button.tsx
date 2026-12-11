"use client";

import { Button } from "@korza/ui";

/** Opens the browser print dialog; "Save as PDF" there gives the PDF. No PDF library. */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button variant="outline" onClick={() => window.print()} className="print:hidden">
      {label}
    </Button>
  );
}
