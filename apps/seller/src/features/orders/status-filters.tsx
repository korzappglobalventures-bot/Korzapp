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
  // A later chip chosen before a reload or Back sits off-screen in the sideways row: bring it into view, but ONLY
  // when it is not already fully visible, so clicking a visible chip never moves the row (QA issue 02). The chip is
  // found by our own data-selected mark, not by aria-current: the router also marks the "All" link current for
  // every status (its search object is a subset of any other), and querySelector then returned "All" first and
  // scrolled the row back to the start on every click.
  useEffect(() => {
    const row = list.current;
    const el = row?.querySelector<HTMLElement>('[data-selected="true"]');
    if (!row || !el) return;
    const rowBox = row.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (box.left >= rowBox.left && box.right <= rowBox.right) return;
    // Scroll the row itself sideways; scrollIntoView could also move the page vertically.
    const delta =
      box.left < rowBox.left ? box.left - rowBox.left - 16 : box.right - rowBox.right + 16;
    row.scrollTo?.({ left: row.scrollLeft + delta });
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
            activeOptions={{ exact: true, includeSearch: true }}
            data-selected={!active ? "true" : undefined}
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
              activeOptions={{ exact: true, includeSearch: true }}
              data-selected={active === s ? "true" : undefined}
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
