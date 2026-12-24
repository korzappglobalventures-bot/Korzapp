import { buttonVariants, cn } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useTranslations } from "use-intl";
import { SELLER_STATUS_FILTERS, type SellerStatusFilter } from "./filters";
import { useShipmentStatusLabel } from "./hooks";

export function StatusFilters({ active }: { active: SellerStatusFilter | undefined }) {
  const t = useTranslations("orders");
  const label = useShipmentStatusLabel();
  const list = useRef<HTMLUListElement>(null);
  // A later chip chosen before a reload or Back sits off-screen in the sideways row: bring it into view.
  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('[aria-current="page"]');
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);
  const chip = (selected: boolean) =>
    cn(buttonVariants({ variant: selected ? "default" : "outline", size: "default" }), "shrink-0");
  return (
    <nav aria-label={t("seller.filterLabel")}>
      {/* py-1 keeps the focus ring of a chip inside the scrolling row (it was cut off along the top). */}
      <ul ref={list} className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 pb-2">
        <li className="shrink-0">
          <Link
            to="/orders"
            search={{}}
            className={chip(!active)}
            aria-current={!active ? "page" : undefined}
          >
            {t("seller.filterAll")}
          </Link>
        </li>
        {SELLER_STATUS_FILTERS.map((s) => (
          <li key={s} className="shrink-0">
            <Link
              to="/orders"
              search={{ status: s }}
              className={chip(active === s)}
              aria-current={active === s ? "page" : undefined}
            >
              {label(s)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
