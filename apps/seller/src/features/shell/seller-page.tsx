import { BackLink, PageHeader, useToast, type ToastApi } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";

/** Where the back link of a page goes: "more" (every screen reached from More), a named page, or none (a tab root). */
export type SellerBack =
  "more" | { to: string; label: string; params?: Record<string, string> } | null;

/** The back link above the h1 (wave 1 T6, T8): chevron plus the destination's name, at least 48 px tall. */
export function SellerBackLink({ back }: { back: Exclude<SellerBack, null> }) {
  const c = useTranslations("common");
  if (back === "more") {
    return (
      <BackLink asChild>
        <Link to="/more">{c("sellerUi.backToMore")}</Link>
      </BackLink>
    );
  }
  return (
    <BackLink asChild>
      {/* The route is checked where the page is declared; the router's typed `to` cannot follow a string here. */}
      <Link to={back.to as never} params={back.params as never}>
        {back.label}
      </Link>
    </BackLink>
  );
}

/**
 * The frame of every seller page (wave 1 T6): one <main> of the same width, the shared PageHeader with the back link
 * above one h1, and the content. A bottom-nav tab root passes `back={null}`.
 */
export function SellerPage({
  title,
  back,
  description,
  meta,
  actions,
  titleClassName,
  wide = false,
  children,
}: {
  title: ReactNode;
  back: SellerBack;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** Use "sr-only" when the page's content renders the visible name itself (e.g. while a record loads). */
  titleClassName?: string;
  /** The dashboard-look width (max-w-5xl) for screens with tables, cards in a grid or charts. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={
        wide
          ? "mx-auto w-full max-w-5xl space-y-4 p-4 outline-none md:p-6"
          : "mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
      }
    >
      <PageHeader
        className={titleClassName === "sr-only" ? "mb-0 [&_h1]:sr-only" : "mb-2"}
        back={back ? <SellerBackLink back={back} /> : undefined}
        title={title}
        description={description}
        meta={meta}
        actions={actions}
      />
      {children}
    </main>
  );
}

const noToast: ToastApi = { toast: () => 0, dismiss: () => {} };

/**
 * The app's toast, or a silent stand-in when a component is rendered alone in a unit test without the root's
 * ToastProvider. The inline FormMessage next to the button stays the primary feedback; a toast is the extra
 * confirmation on long pages.
 */
export function useSellerToast(): ToastApi {
  try {
    return useToast();
  } catch {
    return noToast;
  }
}
