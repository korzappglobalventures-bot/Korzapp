"use client";

import type { Locale } from "@korza/i18n";
import { buttonVariants, cn, Input, Search } from "@korza/ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { localePath } from "../catalog/paths";
import { clearedQueryHref, MIN_SUGGEST_LENGTH, normalizeQuery, searchHref } from "./params";
import { headerT, MAX_SUGGESTIONS, type HeaderStrings } from "./header-strings";
import type { Suggestion } from "./types";

const DEBOUNCE_MS = 250;

/**
 * Header search box with autocomplete: the ARIA 1.2 combobox pattern (input role="combobox" with
 * a listbox; focus stays in the input and aria-activedescendant names the highlighted option).
 * Without JavaScript it is a plain GET form to /search, so search always works.
 * Keys: ArrowDown/ArrowUp move, Enter opens the highlighted option or submits the typed text,
 * Escape closes the list. Suggestions are an extra: a failed fetch just shows none.
 */
export function SearchBox({ locale, strings }: { locale: Locale; strings: HeaderStrings }) {
  // Prefill with the current query on the results page. The key re-mounts the box when the
  // URL's query changes (back/forward, a suggestion click) so the field always matches the URL.
  const pathname = usePathname() ?? "/";
  const params = useSearchParams();
  // Both forms: a default-locale URL may be typed with or without its /en prefix.
  const onSearchPage =
    pathname === localePath(locale, "/search") || pathname === `/${locale}/search`;
  const urlQuery = onSearchPage ? (params.get("q") ?? "") : "";
  // The full search URL (params minus the query) is what "clear" goes back to: the chosen filters stay in the URL.
  const clearHref = onSearchPage && urlQuery ? clearedQueryHref(locale, params) : null;
  return (
    <SearchBoxInner locale={locale} strings={strings} initial={urlQuery} clearHref={clearHref} />
  );
}

/** Static stand-in while the box hydrates: the same GET form, no suggestions. */
export function SearchBoxPlain({ locale, strings }: { locale: Locale; strings: HeaderStrings }) {
  const t = headerT(strings);
  return (
    <form
      role="search"
      action={localePath(locale, "/search")}
      method="get"
      className="flex w-full items-center gap-2"
    >
      <label htmlFor="search-plain-input" className="sr-only">
        {t("box.label")}
      </label>
      <div className="relative min-w-0 flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          className="rounded-xl bg-muted pl-10 focus-visible:bg-background"
          id="search-plain-input"
          name="q"
          type="search"
          placeholder={t("box.placeholder")}
          autoComplete="off"
        />
      </div>
      <button
        type="submit"
        className={cn(buttonVariants({ variant: "outline" }), "shrink-0 rounded-xl")}
      >
        {t("box.submit")}
      </button>
    </form>
  );
}

function SearchBoxInner({
  locale,
  strings,
  initial,
  clearHref,
}: {
  locale: Locale;
  strings: HeaderStrings;
  initial: string;
  /** Where an emptied box goes (the results page without a query); null when there is nothing to clear (not on a search with words). */
  clearHref: string | null;
}) {
  const t = headerT(strings);
  const router = useRouter();
  const uid = useId();
  const listId = `${uid}-list`;
  const inputId = `${uid}-input`;
  const [value, setValue] = useState(initial);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controller = useRef<AbortController | null>(null);
  // True between our own "clear" navigation and the URL catching up, so the URL change does not overwrite what the visitor types next.
  const clearing = useRef(false);
  const synced = useRef(initial);

  // The field follows the URL (back/forward, a suggestion click, the page's own links), except for our own clear.
  useEffect(() => {
    if (initial === synced.current) return;
    synced.current = initial;
    if (clearing.current && initial === "") {
      clearing.current = false;
      return;
    }
    clearing.current = false;
    cancelPending();
    setValue(initial);
    setSuggestions([]);
    close();
  }, [initial]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      controller.current?.abort();
    },
    [],
  );

  function cancelPending() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    controller.current?.abort();
    controller.current = null;
  }

  function close() {
    setOpen(false);
    setActive(-1);
  }

  function schedule(text: string) {
    cancelPending();
    const q = normalizeQuery(text);
    if (Array.from(q).length < MIN_SUGGEST_LENGTH) {
      setSuggestions([]);
      close();
      return;
    }
    timer.current = setTimeout(() => {
      const ctl = new AbortController();
      controller.current = ctl;
      fetch(`/api/search/suggest?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
        .then((res) => (res.ok ? res.json() : { suggestions: [] }))
        .then((body: { suggestions?: Suggestion[] }) => {
          const list = Array.isArray(body.suggestions)
            ? body.suggestions.slice(0, MAX_SUGGESTIONS)
            : [];
          setSuggestions(list);
          setActive(-1);
          setOpen(list.length > 0);
        })
        .catch(() => {
          // Aborted (a newer keystroke) or offline: show no suggestions, never an error.
          if (!ctl.signal.aborted) {
            setSuggestions([]);
            close();
          }
        });
    }, DEBOUNCE_MS);
  }

  /** Box emptied (backspace, the field's own clear button, Escape): drop the query and show the full list, no Search press needed. */
  function clear() {
    cancelPending();
    close();
    setSuggestions([]);
    setValue("");
    if (clearHref) {
      clearing.current = true;
      router.push(clearHref);
    }
  }

  function go(text: string) {
    cancelPending();
    const q = normalizeQuery(text);
    close();
    setSuggestions([]);
    if (!q) {
      // Search pressed on an empty box while results are shown: the same as clearing it.
      clear();
      return;
    }
    setValue(q);
    router.push(searchHref(locale, { q }));
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    // Client-side navigation when JS is up; the native GET submit is the no-JS fallback.
    e.preventDefault();
    const highlighted = open && active >= 0 ? suggestions[active] : undefined;
    go(highlighted ? highlighted.text : value);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const n = suggestions.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (n === 0) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setOpen(true);
      setActive((a) => (a < 0 ? (step === 1 ? 0 : n - 1) : (a + step + n) % n));
    } else if (e.key === "Escape") {
      e.preventDefault();
      // First Escape closes the suggestions; with none open it clears the text (and the results, on a search page).
      if (open) close();
      else if (value !== "") clear();
    }
  }

  const showList = open && suggestions.length > 0;

  return (
    <form
      role="search"
      action={localePath(locale, "/search")}
      method="get"
      onSubmit={onSubmit}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
      className="relative flex w-full items-center gap-2"
    >
      <label htmlFor={inputId} className="sr-only">
        {t("box.label")}
      </label>
      <div className="relative min-w-0 flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          className="rounded-xl bg-muted pl-10 focus-visible:bg-background"
          id={inputId}
          name="q"
          type="search"
          role="combobox"
          value={value}
          placeholder={t("box.placeholder")}
          autoComplete="off"
          enterKeyHint="search"
          maxLength={200}
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          {...(showList && active >= 0 ? { "aria-activedescendant": `${uid}-opt-${active}` } : {})}
          onChange={(e) => {
            const next = e.target.value;
            if (next === "") {
              clear();
              return;
            }
            setValue(next);
            schedule(next);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
        />
      </div>
      <button
        type="submit"
        className={cn(buttonVariants({ variant: "outline" }), "shrink-0 rounded-xl")}
      >
        {t("box.submit")}
      </button>
      <ul
        id={listId}
        role="listbox"
        aria-label={t("box.suggestionsLabel")}
        hidden={!showList}
        className="absolute inset-x-0 top-full z-40 mt-1 max-h-80 overflow-auto rounded-md border border-border bg-background py-1 shadow-md"
      >
        {showList
          ? suggestions.map((s, i) => (
              // Keyboard use stays in the input (aria-activedescendant); the option is
              // mouse/touch only, so it is deliberately not focusable.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={`${s.kind}:${s.text}`}
                id={`${uid}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                // Keep focus in the input so the blur handler does not close the list first.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => go(s.text)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3",
                  i === active ? "bg-accent text-accent-foreground" : "hover:bg-accent",
                )}
              >
                <span>{s.text}</span>
                <span className="text-xs text-muted-foreground">{t(`box.kind.${s.kind}`)}</span>
              </li>
            ))
          : null}
      </ul>
      <div role="status" aria-live="polite" className="sr-only">
        {showList ? t("box.suggestionsCount", { count: suggestions.length }) : ""}
      </div>
    </form>
  );
}
