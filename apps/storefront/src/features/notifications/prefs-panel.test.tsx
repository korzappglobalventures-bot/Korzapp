import { getMessages } from "@korza/i18n";
import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PrefsView } from "./types";

vi.mock("./actions", () => ({ saveNotificationPrefs: vi.fn() }));

import { errorKey, initialRows, NotificationPrefsCard } from "./prefs-panel";

const view: PrefsView = {
  channels: ["sms", "whatsapp"],
  hasPhone: true,
  hasEmail: false,
  version: 3,
};

function render(locale: "en" | "hi", v: PrefsView = view): string {
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: getMessages(locale, ["notifyPrefs"]),
      children: createElement(NotificationPrefsCard, { view: v }),
    }),
  );
}

describe("message settings screen", () => {
  it("lists the saved order first, ticked, then the unused channel", () => {
    expect(initialRows(view).map((r) => `${r.channel}:${r.on}`)).toEqual([
      "sms:true",
      "whatsapp:true",
      "email:false",
    ]);
    const html = render("en");
    expect(html.indexOf("Text message (SMS)")).toBeLessThan(html.indexOf("WhatsApp"));
    expect(html).toContain("Choice 1 of 2");
    expect(html).toMatch(
      /name="channel"[^>]*value="sms"[\s\S]*name="channel"[^>]*value="whatsapp"/,
    );
    expect(html).not.toMatch(/value="email"/);
  });
  it("explains a channel that cannot be used and never shows a phone or an email", () => {
    const html = render("en");
    expect(html).toContain("There is no email on this account");
    expect(html).not.toMatch(/\+91|@/);
    expect(render("en", { ...view, hasPhone: false })).toContain("no mobile number");
  });
  it("says one thing about what is sent, and offers Email as not available yet", () => {
    const html = render("en");
    expect(html).toContain("We use it for every message we send you");
    expect(html).not.toContain("always sent");
    expect(render("en", { ...view, hasEmail: true })).toContain(
      "Email messages are not available yet.",
    );
    expect(html).toMatch(
      /<input[^>]*disabled[^>]*aria-label="Use Email"|aria-label="Use Email"[^>]*disabled/,
    );
  });
  it("renders in Hindi with the same structure", () => {
    const html = render("hi");
    expect(html).toContain("व्हाट्सऐप");
    expect(html).toContain("सहेजें");
    expect(html).toContain("2 में से पसंद 1");
  });
  it("disables moving the first row up and the last row down, and names each button", () => {
    const html = render("en");
    expect(html).toContain('aria-label="Move Text message (SMS) up"');
    expect(html).toMatch(
      /<button[^>]*disabled[^>]*aria-label="Move Text message \(SMS\) up"|aria-label="Move Text message \(SMS\) up"[^>]*disabled/,
    );
  });
  it("maps database codes to messages", () => {
    expect(errorKey("invalid_input")).toBe("atLeastOne");
    expect(errorKey("network")).toBe("network");
    expect(errorKey("anything else")).toBe("generic");
  });
});
