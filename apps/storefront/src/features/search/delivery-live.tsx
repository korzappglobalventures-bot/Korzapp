"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { loadDeliveryLabels, type LoadedDelivery } from "./delivery-actions";
import { hasSessionHint, readPincodeFlag } from "./pincode";

// The per-visitor part of the static home page, filled in on the client (the same pattern as the wishlist hearts): every card
// registers its seller in its first effect, the ids of one page load are collected in one tick, and ONE server action answers for
// all of them (chunks of 100). Nothing is asked when the visitor has no chosen pincode and does not look signed in, so an anonymous
// visitor costs no request at all. Words and tone come ready from the server; no translation happens here.

type Ctx = { labels: Readonly<LoadedDelivery>; register: (sellerId: string) => void };
const DeliveryContext = createContext<Ctx | null>(null);

const CHUNK = 100;
// Ask when the visitor chose a pincode, or looks signed in (a default address may give one). An anonymous visitor with no chosen
// pincode still costs no request.
const mayHavePincode = () =>
  typeof document !== "undefined" &&
  (readPincodeFlag(document.cookie) !== null || hasSessionHint(document.cookie));

export function DeliveryProvider({ locale, children }: { locale: string; children: ReactNode }) {
  const [labels, setLabels] = useState<Readonly<LoadedDelivery>>({});
  const asked = useRef(new Set<string>());
  const pending = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const register = useCallback(
    (sellerId: string) => {
      if (asked.current.has(sellerId)) return;
      asked.current.add(sellerId);
      pending.current.push(sellerId);
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        const ids = pending.current;
        pending.current = [];
        if (!mayHavePincode()) return;
        for (let i = 0; i < ids.length; i += CHUNK) {
          void loadDeliveryLabels(locale, ids.slice(i, i + CHUNK)).then(
            (got) => setLabels((prev) => ({ ...prev, ...got })),
            () => undefined, // no labels
          );
        }
      }, 0);
    },
    [locale],
  );

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const value = useMemo(() => ({ labels, register }), [labels, register]);
  return <DeliveryContext.Provider value={value}>{children}</DeliveryContext.Provider>;
}

const TONE = {
  ok: "text-success",
  warn: "text-warning",
  muted: "text-muted-foreground",
} as const;

/** The delivery line of one card (inline: it sits inside the card's link). Renders nothing until the words arrive. */
export function CardDeliveryLine({ sellerId }: { sellerId: string }) {
  const ctx = useContext(DeliveryContext);
  const register = ctx?.register;
  useEffect(() => {
    register?.(sellerId);
  }, [register, sellerId]);
  const d = ctx?.labels[sellerId];
  if (!d) return null;
  return <span className={`text-sm ${TONE[d.tone]}`}>{d.label}</span>;
}
