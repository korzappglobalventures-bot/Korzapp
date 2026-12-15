import type { ReactNode } from "react";

/**
 * Text alternative of a chart (docs/DESIGN.md 6.4): the numbers behind the picture as a real table, one click away
 * for everyone and reachable by a screen reader. The chart itself is `role="img"` with a short summary; this holds
 * the detail. Nothing here depends on colour: every value is printed.
 */
export function ChartData({
  summary,
  caption,
  toggle,
  columns,
  rows,
}: {
  /** One sentence for a screen reader: the shape of the data (peak, total). */
  summary: string;
  caption: string;
  /** Label of the disclosure control, e.g. "Show the numbers". */
  toggle: string;
  columns: string[];
  rows: ReactNode[][];
}) {
  return (
    <details className="text-sm">
      <summary className="inline-flex min-h-[max(2.75rem,var(--target-min,0px))] cursor-pointer items-center rounded-md px-1 text-primary underline underline-offset-4 outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring">
        {toggle}
      </summary>
      <p className="py-1 text-muted-foreground">{summary}</p>
      <div className="max-h-64 overflow-auto">
        <table className="w-full border-collapse text-left tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c} scope="col" className="border-b border-border px-2 py-1 font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((cell, j) =>
                  j === 0 ? (
                    <th
                      key={j}
                      scope="row"
                      className="border-b border-border px-2 py-1 font-normal"
                    >
                      {cell}
                    </th>
                  ) : (
                    <td key={j} className="border-b border-border px-2 py-1">
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
