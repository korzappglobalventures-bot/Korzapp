import {
  BadgeCheck,
  BookOpen,
  Button,
  Card,
  ChartLine,
  ChevronRight,
  cn,
  EmptyState,
  FileText,
  Input,
  LifeBuoy,
  Megaphone,
  MessageSquare,
  Package,
  PageHeader,
  Percent,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Store,
  TicketPercent,
  Truck,
  User,
  Wallet,
} from "@korza/ui";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState, type ComponentType, type SVGProps } from "react";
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
    | "/settings/agreement"
    | "/products"
    | "/onboarding/status"
    | "/coupons"
    | "/earnings"
    | "/performance"
    | "/settings/licences"
    | "/settings/subscription"
    | "/payments"
    | "/reviews"
    | "/returns"
    | "/support";
  icon: Icon;
  title: string;
  hint: string;
};
type Group = { key: string; heading: string; tint: string; icon: Icon; items: Item[] };

/** One row of More: icon, title and hint as one link (the accessible name is the title and the hint). */
function MoreLink({
  to,
  icon: ItemIcon,
  title,
  hint,
}: {
  to: string;
  icon: Icon;
  title: string;
  hint: string;
}) {
  return (
    <Link
      // `to` is a known route: either typed in Item, or checked against the route tree (the agent's deliveries).
      to={to as never}
      className="flex min-h-14 items-center gap-3 px-4 py-3 outline-offset-[-2px] hover:bg-secondary/50 focus-visible:outline-2 focus-visible:outline-ring"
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
      <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
    </Link>
  );
}

/**
 * The "More" destination of the bottom bar: everything without a tab of its own, in four groups (store, sales and money,
 * customers, settings), laid out as a 2x2 grid on wide screens so a seller scans a heading instead of thirteen cards.
 * Each row is one link whose text is the title and the hint, the same accessible name as before the grouping.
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
  const sb = useTranslations("sellerSubscription");
  const np = useTranslations("notifyPrefs");
  const w3 = useTranslations("wave3Seller");
  const lc = useTranslations("wave3AdminCatalog");
  const { agentOnly } = useAgentOnly();
  const router = useRouter();
  const hasDeliveriesRoute = "/deliveries" in router.routesByPath;
  const [query, setQuery] = useState("");

  if (agentOnly) {
    // A delivery agent keeps the screens that are theirs (class A 14): their deliveries, returns, their own support
    // tickets and their notifications. The deliveries screen is another worker's route; it is listed only once the
    // generated route tree has it, so this page never links to a 404.
    const agentItems: { to: string; icon: Icon; title: string; hint: string }[] = [
      ...(hasDeliveriesRoute
        ? [
            {
              to: "/deliveries",
              icon: Truck,
              title: t("agent.deliveries"),
              hint: t("agent.deliveriesHint"),
            },
          ]
        : []),
      { to: "/returns", icon: RotateCcw, title: rt("more.title"), hint: rt("more.hint") },
      { to: "/support", icon: LifeBuoy, title: h("more.title"), hint: h("more.hint") },
      {
        to: "/notifications",
        icon: MessageSquare,
        title: t("agent.notifications"),
        hint: t("agent.notificationsHint"),
      },
    ];
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl space-y-4 p-4 outline-none md:p-6"
      >
        <PageHeader title={t("more.title")} className="mb-2" />
        <Card className="p-4">
          <p className="text-base">{t("more.agentNote")}</p>
        </Card>
        <Card className="overflow-hidden rounded-2xl p-0">
          <ul className="divide-y divide-border">
            {agentItems.map(({ to, icon: ItemIcon, title, hint }) => (
              <li key={to}>
                <MoreLink to={to} icon={ItemIcon} title={title} hint={hint} />
              </li>
            ))}
          </ul>
        </Card>
      </main>
    );
  }

  const groups: Group[] = [
    {
      key: "shop",
      heading: t("more.groupShop"),
      tint: "bg-primary/10 text-primary",
      icon: Store,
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
        {
          to: "/performance",
          icon: ChartLine,
          title: w3("performance.title"),
          hint: w3("performance.moreHint"),
        },
        {
          to: "/settings/licences",
          icon: FileText,
          title: lc("sellerLicences.more"),
          hint: lc("sellerLicences.moreHint"),
        },
        { to: "/onboarding/status", icon: FileText, title: o("more.title"), hint: o("more.hint") },
      ],
    },
    {
      key: "money",
      heading: t("more.groupMoney"),
      tint: "bg-success/10 text-success",
      icon: Wallet,
      items: [
        { to: "/payments", icon: Wallet, title: f("more.title"), hint: f("more.hint") },
        { to: "/earnings", icon: ChartLine, title: e("more.title"), hint: e("more.hint") },
        { to: "/coupons", icon: TicketPercent, title: cp("more.title"), hint: cp("more.hint") },
        {
          to: "/settings/subscription",
          icon: Megaphone,
          title: sb("more.title"),
          hint: sb("more.hint"),
        },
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
      tint: "bg-info/10 text-info",
      icon: User,
      items: [
        { to: "/reviews", icon: Star, title: r("more.title"), hint: r("more.hint") },
        { to: "/returns", icon: RotateCcw, title: rt("more.title"), hint: rt("more.hint") },
        { to: "/support", icon: LifeBuoy, title: h("more.title"), hint: h("more.hint") },
      ],
    },
    {
      key: "settings",
      heading: t("more.groupSettings"),
      tint: "bg-warning/10 text-warning",
      icon: SlidersHorizontal,
      items: [
        { to: "/settings/messages", icon: MessageSquare, title: np("title"), hint: np("moreHint") },
        {
          to: "/settings/agreement",
          icon: BookOpen,
          title: t("agreement.title"),
          hint: t("agreement.moreHint"),
        },
      ],
    },
  ];

  const needle = query.trim().toLowerCase();
  const filteredGroups = needle
    ? groups
        .map((g) => ({
          ...g,
          items: g.items.filter(
            (i) => i.title.toLowerCase().includes(needle) || i.hint.toLowerCase().includes(needle),
          ),
        }))
        .filter((g) => g.items.length > 0)
    : groups;
  const totalMatches = filteredGroups.reduce((n, g) => n + g.items.length, 0);

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-5xl space-y-6 p-4 outline-none md:p-6"
    >
      <PageHeader
        className="mb-2"
        title={t("more.title")}
        description={t("more.subtitle")}
        actions={
          <div className="relative w-full sm:w-64">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label={t("more.searchLabel")}
              placeholder={t("more.searchPlaceholder")}
              value={query}
              onChange={(ev) => setQuery(ev.target.value)}
              className="pl-9"
            />
          </div>
        }
      />

      {totalMatches === 0 ? (
        <EmptyState
          icon={<Search aria-hidden="true" />}
          title={t("more.noMatches")}
          hint={t("more.noMatchesHint")}
          action={
            <Button type="button" variant="outline" size="lg" onClick={() => setQuery("")}>
              {t("more.clearSearch")}
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {filteredGroups.map((g) => {
            const GroupIcon = g.icon;
            return (
              <section key={g.key} aria-labelledby={`more-${g.key}`} className="space-y-2">
                <h2
                  id={`more-${g.key}`}
                  className="flex items-center gap-2 px-1 text-sm font-semibold text-muted-foreground"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full",
                      g.tint,
                    )}
                  >
                    <GroupIcon className="size-3.5" />
                  </span>
                  {g.heading}
                  <span aria-hidden="true" className="font-normal text-muted-foreground">
                    {g.items.length}
                  </span>
                </h2>
                <Card className="overflow-hidden rounded-2xl p-0">
                  <ul className="divide-y divide-border">
                    {g.items.map(({ to, icon: ItemIcon, title, hint }) => (
                      <li key={to}>
                        <MoreLink to={to} icon={ItemIcon} title={title} hint={hint} />
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
