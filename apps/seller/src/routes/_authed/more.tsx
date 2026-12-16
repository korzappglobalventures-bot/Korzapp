import { Card } from "@korza/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { useAgentOnly } from "../../features/auth/seller-role";

export const Route = createFileRoute("/_authed/more")({ component: MorePage });

/** The "More" destination of the bottom bar: a short list of settings pages. Items are added as their routes land. */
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
        <h1 className="text-xl font-semibold">{t("more.title")}</h1>
        <Card className="p-4">
          <p className="text-base">{t("more.agentNote")}</p>
        </Card>
      </main>
    );
  }
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("more.title")}</h1>
      <ul className="space-y-3">
        <li>
          <Link
            to="/settings/store"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{t("more.storeProfile")}</p>
              <p className="text-sm text-muted-foreground">{t("more.storeProfileHint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/settings/maker"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{mk("more.title")}</p>
              <p className="text-sm text-muted-foreground">{mk("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/settings/commission"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{cr("more.title")}</p>
              <p className="text-sm text-muted-foreground">{cr("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/coupons"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{cp("more.title")}</p>
              <p className="text-sm text-muted-foreground">{cp("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/settings/messages"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{np("title")}</p>
              <p className="text-sm text-muted-foreground">{np("moreHint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/earnings"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{e("more.title")}</p>
              <p className="text-sm text-muted-foreground">{e("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/payments"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{f("more.title")}</p>
              <p className="text-sm text-muted-foreground">{f("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/settings/delivery"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{d("more.title")}</p>
              <p className="text-sm text-muted-foreground">{d("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/products"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{p("more.title")}</p>
              <p className="text-sm text-muted-foreground">{p("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/onboarding/status"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{o("more.title")}</p>
              <p className="text-sm text-muted-foreground">{o("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/reviews"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{r("more.title")}</p>
              <p className="text-sm text-muted-foreground">{r("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/returns"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{rt("more.title")}</p>
              <p className="text-sm text-muted-foreground">{rt("more.hint")}</p>
            </Card>
          </Link>
        </li>
        <li>
          <Link
            to="/support"
            className="block min-h-14 rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Card className="space-y-1 p-4">
              <p className="text-base font-medium">{h("more.title")}</p>
              <p className="text-sm text-muted-foreground">{h("more.hint")}</p>
            </Card>
          </Link>
        </li>
      </ul>
    </main>
  );
}
