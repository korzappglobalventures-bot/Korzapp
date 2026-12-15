import { getSiteNotice } from "./api";
import { noticeText } from "./parse";

/** A thin line above the header on every shop page. Text only; it blocks nothing. Renders nothing when there is no notice. */
export async function SiteNotice({ locale }: { locale: "en" | "hi" }) {
  const notice = await getSiteNotice();
  if (!notice) return null;
  return (
    <div
      role="status"
      className="border-b border-border bg-muted px-4 py-2 text-center text-sm print:hidden"
    >
      {noticeText(notice, locale)}
    </div>
  );
}
