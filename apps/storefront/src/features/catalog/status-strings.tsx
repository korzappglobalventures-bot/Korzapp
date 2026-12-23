"use client";

import { createContext, useContext, type ReactNode } from "react";

// The words of the shop error and not-found views, picked on the server by the shop layout.
// error.tsx must be a client component, and importing the message files there put both languages'
// files (and, for the catalogue, next-intl's translator) into the first load. Reading a message
// file directly in the browser also breaks once messages are precompiled (next.config.ts).
export type SignedInErrorStrings = { title: string; hint: string; retry: string };

export type StatusStrings = {
  errorTitle: string;
  errorHint: string;
  errorRetry: string;
  notFoundTitle: string;
  notFoundHint: string;
  notFoundAction: string;
  /** "Search products": the way forward the not-found hint promises. */
  notFoundSearch: string;
  /** The cart, checkout and account error views (features/cart/route-error.tsx). */
  signedIn: { checkout: SignedInErrorStrings; orders: SignedInErrorStrings };
};

const StatusStringsContext = createContext<StatusStrings | null>(null);

export function StatusStringsProvider({
  strings,
  children,
}: {
  strings: StatusStrings;
  children: ReactNode;
}) {
  return <StatusStringsContext.Provider value={strings}>{children}</StatusStringsContext.Provider>;
}

export function useStatusStrings(): StatusStrings {
  const strings = useContext(StatusStringsContext);
  // The shop layout always renders the provider above its error and not-found views.
  if (!strings) throw new Error("StatusStringsProvider is missing above a shop status view");
  return strings;
}
