import {
  BadgeCheck,
  Card,
  ChartLine,
  ChevronRight,
  FileText,
  LifeBuoy,
  MessageSquare,
  Package,
  PageHeader,
  Percent,
  RotateCcw,
  Star,
  Store,
  TicketPercent,
  Truck,
  Wallet,
} from "@korza/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { ComponentType, SVGProps } from "react";
import { useTranslations } from "use-intl";
import { useAgentOnly } from "../../features/auth/seller-role";

export const Route = createFileRoute("/_authed/more")({ component: MorePage });

type Icon = ComponentType<SVGProps<SVGSVGElement>>;
type Item = {
  to:
    | "/settings/store"
    | "/settings/maker"
    | "/settings/delivery"
    | "/settings/commission"
    | "/settings/messages"
    | "/products"
    | "/onboarding/status"
    | "/coupons"
    | "/earnings"
    | "/payments"
    | "/reviews"
    | "/returns"
    | "/support";
  icon: Icon;
  title: string;
  hint: string;
};

/**
 * The "More" destination of the bottom bar: everything without a tab of its own, in four groups (store, sales and money,
 * customers, settings) so a seller scans a heading instead of thirteen cards. Each row is one link whose text is the
 * title and the hint, the same accessible name as before the grouping.
 */
function MorePage() {
  const t = useTranslations("store");
  const o = useTranslations("onboarding");
  const p = useTranslations("products");
  const d = useTranslations("delivery");
  const e = useTranslations("earnings");
  const f = useTranslations("finance");
  const r = useTranslations("sellerReviews");
  const h = useTranslations("sellerSupport");
  const rt = useTranslations("sellerReturns");
  const mk = useTranslations("sellerMaker");
  const cr = useTranslations("sellerCommission");
  const cp = useTranslations("sellerCoupons");
  const np = useTranslations("notifyPrefs");
  const { agentOnly } = useAgentOnly();
  if (agentOnly) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
      >
        <PageHeader title={t("more.title")} className="mb-2" />
        <Card className="p-4">
          <p className="text-base">{t("more.agentNote")}</p>
        </Card>
      </main>
    );
  }

  const groups: { key: string; heading: string; items: Item[] }[] = [
    {
      key: "shop",
      heading: t("more.groupShop"),
      items: [
        {
          to: "/settings/store",
          icon: Store,
          title: t("more.storeProfile"),
          hint: t("more.storeProfileHint"),
        },
        { to: "/settings/maker", icon: BadgeCheck, title: mk("more.title"), hint: mk("more.hint") },
        { to: "/settings/delivery", icon: Truck, title: d("more.title"), hint: d("more.hint") },
        { to: "/products", icon: Package, title: p("more.title"), hint: p("more.hint") },
        { to: "/onboarding/status", icon: FileText, title: o("more.title"), hint: o("more.hint") },
      ],
    },
    {
      key: "money",
      heading: t("more.groupMoney"),
      items: [
        { to: "/payments", icon: Wallet, title: f("more.title"), hint: f("more.hint") },
        { to: "/earnings", icon: ChartLine, title: e("more.title"), hint: e("more.hint") },
        { to: "/coupons", icon: TicketPercent, title: cp("more.title"), hint: cp("more.hint") },
        {
          to: "/settings/commission",
          icon: Percent,
          title: cr("more.title"),
          hint: cr("more.hint"),
        },
      ],
    },
    {
      key: "customers",
      heading: t("more.groupCustomers"),
      items: [
        { to: "/reviews", icon: Star, title: r("more.title"), hint: r("more.hint") },
        { to: "/returns", icon: RotateCcw, title: rt("more.title"), hint: rt("more.hint") },
        { to: "/support", icon: LifeBuoy, title: h("more.title"), hint: h("more.hint") },
      ],
    },
    {
      key: "settings",
      heading: t("more.groupSettings"),
      items: [
        { to: "/settings/messages", icon: MessageSquare, title: np("title"), hint: np("moreHint") },
      ],
    },
  ];

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-6 p-4 outline-none"
    >
      <PageHeader title={t("more.title")} className="mb-2" />
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`more-${g.key}`} className="space-y-2">
          <h2 id={`more-${g.key}`} className="px-1 text-sm font-semibold text-muted-foreground">
            {g.heading}
          </h2>
          <Card className="overflow-hidden rounded-2xl p-0">
            <ul className="divide-y divide-border">
              {g.items.map(({ to, icon: ItemIcon, title, hint }) => (
                <li key={to}>
                  <Link
                    to={to}
                    className="flex min-h-14 items-center gap-3 px-4 py-3 outline-offset-[-2px] hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-primary"
                    >
                      <ItemIcon className="size-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-medium">{title}</span>
                      <span className="block text-sm text-muted-foreground">{hint}</span>
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-5 shrink-0 text-muted-foreground"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ))}
    </main>
  );
}
