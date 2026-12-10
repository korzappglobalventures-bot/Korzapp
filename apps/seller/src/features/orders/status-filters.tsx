import { buttonVariants, cn } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { SELLER_STATUS_FILTERS, type SellerStatusFilter } from "./filters";
import { useShipmentStatusLabel } from "./hooks";

export function StatusFilters({ active }: { active: SellerStatusFilter | undefined }) {
  const t = useTranslations("orders");
  const label = useShipmentStatusLabel();
  const chip = (selected: boolean) =>
    cn(buttonVariants({ variant: selected ? "default" : "outline", size: "default" }), "shrink-0");
  return (
    <nav aria-label={t("seller.filterLabel")}>
      <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2">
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
