"use client";

import { createContext, useContext, type ReactNode } from "react";

// The six words of the shop error and not-found views, picked on the server by the shop layout.
// error.tsx must be a client component, and importing the catalogue messages there put both whole
// `catalog` files (en and hi) and next-intl's translator into every shop page's first load.
export type StatusStrings = {
  errorTitle: string;
  errorHint: string;
  errorRetry: string;
  notFoundTitle: string;
  notFoundHint: string;
  notFoundAction: string;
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
