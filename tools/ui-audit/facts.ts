// Measures a rendered page for the UI audit. Runs IN THE BROWSER through page.evaluate, so it must stay
// self-contained (no imports, no outside variables). It records facts only; rules.mjs decides what is a problem.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Facts {
  url: string;
  viewport: { w: number; h: number };
  doc: { scrollWidth: number; scrollHeight: number };
  main: Box | null;
  headings: { level: number; text: string; box: Box }[];
  controls: {
    tag: string;
    role: string;
    name: string;
    box: Box;
    primary: boolean;
    destructive: boolean;
    /** A selected toggle, tab or current link: styled filled, but a state, not an action. */
    selected: boolean;
    disabled: boolean;
    inDialog: boolean;
    sticky: boolean;
  }[];
  clipped: { text: string; box: Box; reason: string }[];
  overflowX: { selector: string; box: Box; over: number }[];
  smallText: { text: string; px: number }[];
  longLines: { text: string; chars: number }[];
  overlaps: { a: string; b: string; px: number }[];
  images: { src: string; box: Box; natural: boolean; hasSize: boolean; alt: string | null }[];
  text: string;
  fontSizes: Record<string, number>;
  radii: Record<string, number>;
  paging: { labels: string[]; hasNav: boolean };
  stickyBars: { box: Box; position: string }[];
  layoutShift: number;
}

export function collectFacts(): Facts {
  const box = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.left + window.scrollX),
      y: Math.round(r.top + window.scrollY),
      w: Math.round(r.width),
      h: Math.round(r.height),
    };
  };
  // Visually hidden on purpose (sr-only labels, the skip link until it gets focus): not part of the layout.
  const srOnly = (el: Element) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return (
      (r.width <= 2 && r.height <= 2) ||
      (s.clip !== "auto" && s.clip !== "") ||
      s.clipPath.startsWith("inset(50%")
    );
  };
  const visible = (el: Element) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    // Content of a closed <details> keeps layout boxes in Chromium but is not shown; only its summary is.
    const closed = el.closest("details:not([open])");
    if (closed && !el.closest("summary") && el !== closed) return false;
    return (
      s.display !== "none" &&
      s.visibility !== "hidden" &&
      Number(s.opacity) > 0 &&
      r.width > 0 &&
      r.height > 0
    );
  };
  const accName = (el: Element) =>
    (
      el.getAttribute("aria-label") ??
      (el.getAttribute("aria-labelledby")
        ? document.getElementById(el.getAttribute("aria-labelledby")!)?.textContent
        : null) ??
      (el as HTMLElement).innerText ??
      el.getAttribute("title") ??
      ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  const short = (s: string, n = 80) => s.replace(/\s+/g, " ").trim().slice(0, n);

  // Colours of the brand tokens, resolved to rgb by the browser, so a button can be recognised as primary.
  const probe = (v: string) => {
    const d = document.createElement("div");
    d.style.background = `var(${v})`;
    document.body.appendChild(d);
    const c = getComputedStyle(d).backgroundColor;
    d.remove();
    return c;
  };
  const primaryBg = new Set([probe("--primary"), probe("--primary-hover")]);
  const destructiveBg = new Set([probe("--destructive"), probe("--destructive-hover")]);

  const main = document.querySelector("main, [role='main']");

  const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role='heading']")]
    .filter(visible)
    .map((h) => ({
      level: h.getAttribute("aria-level")
        ? Number(h.getAttribute("aria-level"))
        : Number(h.tagName.slice(1)) || 2,
      text: short(h.textContent ?? ""),
      box: box(h),
    }));

  const stickyOrFixed = (el: Element | null): boolean => {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const p = getComputedStyle(e).position;
      if (p === "sticky" || p === "fixed") return true;
    }
    return false;
  };

  const controls = [
    ...document.querySelectorAll(
      "button, a[href], [role='button'], [role='tab'], [role='link'], input:not([type='hidden']), select, textarea, summary",
    ),
  ]
    .filter((el) => visible(el) && !srOnly(el))
    .map((el) => {
      const bg = getComputedStyle(el).backgroundColor;
      return {
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute("role") ?? "",
        name: accName(el),
        box: box(el),
        primary: primaryBg.has(bg),
        destructive: destructiveBg.has(bg),
        selected:
          el.getAttribute("aria-pressed") === "true" ||
          el.getAttribute("aria-selected") === "true" ||
          el.hasAttribute("aria-current") ||
          el.getAttribute("data-state") === "on" ||
          el.getAttribute("data-state") === "active",
        disabled:
          (el as HTMLButtonElement).disabled === true ||
          el.getAttribute("aria-disabled") === "true",
        inDialog: !!el.closest("[role='dialog'], [role='alertdialog']"),
        sticky: stickyOrFixed(el),
      };
    });

  // Text that is cut off with no ellipsis and no way to read it, and boxes wider than their parent.
  const clipped: Facts["clipped"] = [];
  const overflowX: Facts["overflowX"] = [];
  const smallText: Facts["smallText"] = [];
  const longLines: Facts["longLines"] = [];
  const fontSizes: Record<string, number> = {};
  const radii: Record<string, number> = {};
  const textBoxes: { text: string; r: DOMRect; el: Element }[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    if (!visible(el) || srOnly(el)) continue;
    const s = getComputedStyle(el);
    const ownText = [...el.childNodes]
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? "")
      .join("")
      .trim();
    if (ownText) {
      if (!stickyOrFixed(el)) textBoxes.push({ text: ownText, r: el.getBoundingClientRect(), el });
      fontSizes[s.fontSize] = (fontSizes[s.fontSize] ?? 0) + 1;
      const px = parseFloat(s.fontSize);
      if (px < 12) smallText.push({ text: short(ownText, 40), px });
      const cw = el.clientWidth;
      if (
        el.scrollWidth > cw + 1 &&
        s.overflowX !== "visible" &&
        s.textOverflow !== "ellipsis" &&
        !el.title
      )
        clipped.push({ text: short(ownText, 60), box: box(el), reason: "cut without ellipsis" });
      if (el.tagName === "P" && px > 0) {
        const chars = Math.round(el.getBoundingClientRect().width / (px * 0.5));
        if (chars > 95 && ownText.length > 120) longLines.push({ text: short(ownText, 40), chars });
      }
    }
    if (
      s.borderRadius !== "0px" &&
      (s.borderStyle !== "none" || s.backgroundColor !== "rgba(0, 0, 0, 0)")
    )
      radii[s.borderRadius] = (radii[s.borderRadius] ?? 0) + 1;
    const r = el.getBoundingClientRect();
    if (
      r.right > window.innerWidth + 1 &&
      s.position !== "fixed" &&
      !el.closest("[data-scroll-x], .overflow-x-auto")
    )
      overflowX.push({
        selector:
          el.tagName.toLowerCase() +
          (el.className && typeof el.className === "string"
            ? "." + el.className.split(" ").slice(0, 2).join(".")
            : ""),
        box: box(el),
        over: Math.round(r.right - window.innerWidth),
      });
  }

  // Two separate pieces of text drawn on top of each other (e.g. chart labels at a narrow width).
  const overlaps: Facts["overlaps"] = [];
  for (let i = 0; i < textBoxes.length && overlaps.length < 20; i++) {
    for (let j = i + 1; j < textBoxes.length; j++) {
      const a = textBoxes[i]!;
      const b = textBoxes[j]!;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 3 && h > 3)
        overlaps.push({ a: short(a.text, 30), b: short(b.text, 30), px: Math.round(w) });
    }
  }

  const images = [...document.querySelectorAll<HTMLImageElement>("img")]
    .filter(visible)
    .map((img) => ({
      src: img.currentSrc.slice(0, 120),
      box: box(img),
      natural: img.complete && img.naturalWidth > 0,
      hasSize:
        !!(img.getAttribute("width") && img.getAttribute("height")) ||
        getComputedStyle(img).aspectRatio !== "auto",
      alt: img.getAttribute("alt"),
    }));

  const pagingWords =
    /\b(next|previous|show more|load more|page \d+|of \d+)\b|अगला|पिछला|और दिखाएँ|पेज/i;
  const pagingLabels = controls.filter((c) => pagingWords.test(c.name)).map((c) => c.name);

  const stickyBars = [...document.querySelectorAll<HTMLElement>("body *")]
    .filter((el) => {
      const p = getComputedStyle(el).position;
      return (
        (p === "sticky" || p === "fixed") &&
        visible(el) &&
        el.getBoundingClientRect().width > window.innerWidth * 0.5
      );
    })
    .map((el) => ({ box: box(el), position: getComputedStyle(el).position }));

  return {
    url: location.pathname + location.search,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    doc: {
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
    },
    main: main ? box(main) : null,
    headings,
    controls,
    clipped: clipped.slice(0, 40),
    overflowX: overflowX.slice(0, 20),
    smallText: smallText.slice(0, 40),
    longLines: longLines.slice(0, 20),
    overlaps,
    images,
    text: (document.body.innerText ?? "").slice(0, 20000),
    fontSizes,
    radii,
    paging: {
      labels: pagingLabels,
      hasNav: !!document.querySelector("nav[aria-label*='aginat'], nav[aria-label*='पेज']"),
    },
    stickyBars,
    layoutShift: (window as unknown as { __auditCls?: number }).__auditCls ?? 0,
  };
}

/** Injected before the page loads: adds up layout shift (CLS) while the page settles. */
export const CLS_INIT = `
window.__auditCls = 0;
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) window.__auditCls += e.value;
  }).observe({ type: "layout-shift", buffered: true });
} catch {}
`;
