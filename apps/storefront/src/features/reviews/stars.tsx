/**
 * A read-only star rating. The glyphs are decoration; the accessible name carries the number, so a screen reader says
 * "4 out of 5 stars" once instead of reading five symbols.
 */
export function Stars({
  rating,
  label,
  className = "",
}: {
  /** 0..5; fractions round to the nearest whole star for the glyphs (the number is shown separately). */
  rating: number;
  /** Already translated, e.g. "4 out of 5 stars". */
  label: string;
  className?: string;
}) {
  const full = Math.max(0, Math.min(5, Math.round(rating)));
  return (
    <span role="img" aria-label={label} className={`inline-flex text-lg leading-none ${className}`}>
      <span aria-hidden="true" className="text-warning">
        {"★".repeat(full)}
      </span>
      <span aria-hidden="true" className="text-muted-foreground/50">
        {"★".repeat(5 - full)}
      </span>
    </span>
  );
}
