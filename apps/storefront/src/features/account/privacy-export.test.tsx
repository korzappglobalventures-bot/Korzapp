import { getMessages } from "@korza/i18n";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({
  cancelErasure: vi.fn(),
  downloadExport: vi.fn(),
  requestErasure: vi.fn(),
  requestExport: vi.fn(),
  setConsent: vi.fn(),
}));

import { IntlProvider } from "../../i18n/intl-provider";
import { ExportCard } from "./privacy-panels";
import type { ExportsView } from "./types";

const view = (status: "requested" | "ready" | "failed"): ExportsView => ({
  minIntervalHours: 24,
  retentionDays: 7,
  items: [
    {
      requestId: "a1111111-1111-4111-8111-111111111111",
      status,
      requestedAt: "2026-12-12T07:07:34Z",
      expiresAt: null,
      canDownload: false,
    },
  ],
});
const render = (locale: "en" | "hi", v: ExportsView) =>
  renderToStaticMarkup(
    <IntlProvider locale={locale} messages={getMessages(locale, ["privacy"])}>
      <ExportCard view={v} locale={locale} />
    </IntlProvider>,
  );

describe("ExportCard", () => {
  it("uses one clear vocabulary: a copy is requested, then downloaded", () => {
    const out = render("en", view("ready"));
    expect(out).toContain("Get a copy of your data");
    expect(out).toContain("Request a copy of my data");
    expect(out).not.toContain("Request my data");
  });
  it("says why the button is off while a request is waiting", () => {
    const out = render("en", view("requested"));
    expect(out).toContain("already being prepared");
    expect(out).toContain("Waiting to be prepared");
    expect(render("en", view("failed"))).not.toContain("already being prepared");
  });
  it("is in Hindi too", () => {
    expect(render("hi", view("requested"))).toContain("पहले से तैयार हो रही है");
  });
});
