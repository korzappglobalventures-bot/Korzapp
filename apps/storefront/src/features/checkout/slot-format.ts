// Shows a delivery day and slot the way the customer reads them. Days are IST calendar days ("YYYY-MM-DD"), so the
// format pins the time zone: the same day shows the same on every device.
export function formatSlotDay(day: string, locale: string): string {
  const d = new Date(`${day}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return day;
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  }).format(d);
}
