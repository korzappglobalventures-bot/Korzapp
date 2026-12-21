import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { catalogues } from "@korza/i18n";
import { buildAuthMessages, type AuthTranslate } from "./auth-messages";
import { AuthShell } from "./auth-shell";
import { PhoneOtpForm } from "./phone-otp-form";

/** A minimal ICU-ish translator over the real catalogue, so these tests use the real strings. */
function translatorFor(locale: "en" | "hi"): AuthTranslate {
  return (key, values = {}) => {
    const message = key
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown>)[part],
        catalogues[locale].auth,
      );
    if (typeof message !== "string") throw new Error(`missing message ${key}`);
    return message.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]));
  };
}

const render = (locale: "en" | "hi" = "en", size?: "default" | "lg") =>
  renderToStaticMarkup(
    <PhoneOtpForm
      {...(size ? { size } : {})}
      messages={buildAuthMessages(translatorFor(locale), 6)}
      onSendOtp={async () => ({ ok: true })}
      onVerifyOtp={async () => ({ ok: true })}
      onSuccess={() => {}}
      otpLength={6}
      resendCooldownSeconds={60}
    />,
  );

describe("buildAuthMessages", () => {
  it("fills ICU placeholders instead of concatenating fragments", () => {
    const m = buildAuthMessages(translatorFor("en"), 6);
    expect(m.phone.hint).toBe(
      "We'll send a 6-digit code by SMS. New here? We'll create your account.",
    );
    expect(m.otp.description("98765 43210")).toBe("We sent a 6-digit code to +91 98765 43210.");
    expect(m.otp.resendIn(42)).toBe("Send a new code in 42s");
  });

  it("covers every error code the shared mapper can produce", () => {
    const m = buildAuthMessages(translatorFor("hi"), 6);
    for (const code of [
      "invalid_phone",
      "invalid_code",
      "rate_limited",
      "unavailable",
      "network",
    ]) {
      expect(m.errors[code], code).toBeTruthy();
    }
  });
});

describe("PhoneOtpForm (first render)", () => {
  it("renders the phone step with a labelled, numeric, autofill-friendly field", () => {
    const out = render();
    expect(out).toContain("<h1");
    expect(out).toContain("Sign in with your mobile number");
    expect(out).toContain('name="phone"');
    expect(out).toContain('autoComplete="tel-national"');
    expect(out).toContain('inputMode="numeric"');
    expect(out).not.toContain('type="number"');
    expect(out).toContain("+91");
    expect(out).toContain('type="submit"');
  });

  it("uses 44 px controls by default: input, +91 prefix and submit button", () => {
    const out = render();
    expect(out.match(/h-(\[max\(2\.75rem,|11\b)/g)?.length).toBe(3);
    expect(out).not.toContain("h-[max(3rem,");
  });

  it("uses 48 px controls with size=lg: input, +91 prefix and submit button", () => {
    const out = render("en", "lg");
    expect(out.match(/h-(\[max\(3rem,|12\b)/g)?.length).toBe(3);
    expect(out).not.toContain("h-[max(2.75rem,");
  });

  it("links the label and the hint to the phone input", () => {
    const out = render();
    const id = /<input[^>]*\sid="([^"]+)"/.exec(out)?.[1];
    expect(out).toContain(`for="${id}"`);
    expect(out).toContain(`aria-describedby="${id}-hint"`);
  });

  it("shows no error, notice or success message before the user does anything", () => {
    const out = render();
    expect(out).not.toContain('role="alert"');
    expect(out).not.toContain('role="status"');
  });

  it("does not autofocus, so the keyboard does not cover the page on load", () => {
    expect(render()).not.toContain("autofocus");
  });

  it("renders the same structure in Hindi with Hindi copy", () => {
    const out = render("hi");
    expect(out).toContain("अपने मोबाइल नंबर से साइन इन करें");
    expect(out).toContain("मोबाइल नंबर");
    expect(out).toContain("कोड भेजें");
  });
});

describe("AuthShell", () => {
  it("provides one main landmark that the skip link can target", () => {
    const out = renderToStaticMarkup(
      <AuthShell brand={<span>Korzapp</span>}>
        <p>content</p>
      </AuthShell>,
    );
    expect(out.match(/<main/g)).toHaveLength(1);
    expect(out).toContain('id="main-content"');
  });
});
