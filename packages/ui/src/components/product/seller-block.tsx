import { cn } from "../../lib/cn";
import { Card } from "../ui/card";

export function SellerBlock({
  heading,
  name,
  details,
  className,
}: {
  heading: string;
  name: string;
  details: ReadonlyArray<{ label: string; value: string }>;
  className?: string;
}) {
  return (
    <Card className={cn("flex flex-col gap-3 p-4", className)}>
      <h2 className="text-sm font-medium text-muted-foreground">{heading}</h2>
      <p className="text-lg font-bold">{name}</p>
      {details.length > 0 ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-base">
          {details.map((d) => (
            <div key={d.label} className="contents">
              <dt className="text-muted-foreground">{d.label}</dt>
              <dd className="break-words">{d.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Card>
  );
}
