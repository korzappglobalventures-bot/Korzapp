"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { loadSavedIds } from "./actions";

// One shared copy of "which products has this visitor saved", loaded ONCE per page load, and only when the first heart
// on the page asks for it (pages with no heart never call). The shop pages themselves stay static and cached; this is
// the per-user part, filled in on the client. Signed-out visitors: `signedIn` false, nothing saved.
type State = { loaded: boolean; signedIn: boolean; ids: ReadonlySet<string> };
type Ctx = State & {
  ensureLoaded: () => void;
  setLocal: (productId: string, saved: boolean) => void;
};

const WishlistContext = createContext<Ctx | null>(null);

export function WishlistProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ loaded: false, signedIn: false, ids: new Set() });
  const started = useRef(false);

  const ensureLoaded = useCallback(() => {
    if (started.current) return;
    started.current = true;
    void loadSavedIds().then(
      (r) => setState({ loaded: true, signedIn: r.signedIn, ids: new Set(r.ids) }),
      () => setState((s) => ({ ...s, loaded: true })),
    );
  }, []);

  const setLocal = useCallback((productId: string, saved: boolean) => {
    setState((s) => {
      const ids = new Set(s.ids);
      if (saved) ids.add(productId);
      else ids.delete(productId);
      return { ...s, ids };
    });
  }, []);

  const value = useMemo(
    () => ({ ...state, ensureLoaded, setLocal }),
    [state, ensureLoaded, setLocal],
  );
  return <WishlistContext.Provider value={value}>{children}</WishlistContext.Provider>;
}

export function useWishlist(): Ctx {
  const ctx = useContext(WishlistContext);
  if (!ctx) throw new Error("useWishlist must be used inside <WishlistProvider>");
  return ctx;
}
