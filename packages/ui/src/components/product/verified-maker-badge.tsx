import { cn } from "../../lib/cn";
import { ShieldCheck } from "../ui/icons";

/**
 * Verified Maker mark (DESIGN 6.5): a shield shape plus the label, so meaning never rests on colour
 * alone. Render it only for a seller the database reports as verified; there is no "unverified"
 * variant and nothing is shown otherwise.
 */
export function VerifiedMakerBadge({ label, className }: { label: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md bg-maker px-2 py-0.5 text-xs font-medium text-maker-foreground",
        className,
      )}
    >
      <ShieldCheck aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  );
}
