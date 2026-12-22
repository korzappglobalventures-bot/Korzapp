// Next.js 16 proxy (formerly middleware). Two jobs, nothing else (docs/05-system-design.md 8.1,
// docs/RULES.md section 7):
// 1. Session pages: refresh the Supabase session cookie and send signed-out visitors away from
//    pages that need a session (all but /cart).
// 2. Category pages: answer a real 404 for an unknown /c/{slug} (DBSCHEMA C-220). No session work
//    there; the slug list is held in memory (lib/category-guard.ts), never read per request.
// The matcher lists only these paths, so other catalogue pages never pay for the proxy.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { categorySlugFromPath, createSlugGuard, restCategorySlugs } from "./lib/category-guard";
import { supabaseEnv } from "./lib/env";

let categoryGuard: ReturnType<typeof createSlugGuard> | null = null;

export async function proxy(request: NextRequest) {
  const categorySlug = categorySlugFromPath(request.nextUrl.pathname);
  if (categorySlug !== null) {
    if (!categoryGuard) {
      const { url, publishableKey } = supabaseEnv();
      categoryGuard = createSlugGuard({ fetchSlugs: restCategorySlugs(url, publishableKey) });
    }
    // false only when the slug is surely unknown; null (list unreadable) lets the page answer.
    if ((await categoryGuard.isKnown(categorySlug)) === false) {
      // A static page that 404s (app/[locale]/(shop)/missing): the URL stays, the status is real.
      const target = request.nextUrl.clone();
      target.pathname = request.nextUrl.pathname.startsWith("/hi/") ? "/hi/missing" : "/en/missing";
      target.search = "";
      return NextResponse.rewrite(target);
    }
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });
  const { url, publishableKey } = supabaseEnv();

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet, headers) => {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet)
          response.cookies.set(name, value, options);
        // Cache headers keep a CDN from storing a response that carries a session.
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  // getClaims() validates the JWT and refreshes it when it is close to expiry. Nothing may run
  // between creating the client and this call, or sessions get dropped at random.
  const { data } = await supabase.auth.getClaims();

  // /cart is open to guests (PRD 4.1): the proxy only keeps the session fresh there, it never redirects.
  const { pathname: path } = request.nextUrl;
  const guestOk =
    path === "/cart" ||
    path.startsWith("/cart/") ||
    path === "/hi/cart" ||
    path.startsWith("/hi/cart/");

  if (!data?.claims && !guestOk) {
    const { pathname, search } = request.nextUrl;
    const loginPath = pathname.startsWith("/hi/") ? "/hi/login" : "/login";
    const redirect = request.nextUrl.clone();
    redirect.pathname = loginPath;
    redirect.search = `?next=${encodeURIComponent(pathname + search)}`;
    const redirectResponse = NextResponse.redirect(redirect);
    // Carry any cookies the refresh attempt set (for example clearing a dead session).
    for (const cookie of response.cookies.getAll()) redirectResponse.cookies.set(cookie);
    return redirectResponse;
  }

  return response;
}

export const config = {
  // Category pages (job 2), then paths that need a session (job 1), with and without the Hindi prefix. The proxy runs BEFORE the
  // locale rewrite in next.config.ts, so it sees the URL the browser asked for.
  matcher: [
    "/c/:slug",
    "/hi/c/:slug",
    "/account/:path*",
    "/checkout/:path*",
    "/orders/:path*",
    "/pay/:path*",
    "/cart/:path*",
    "/help/new/:path*",
    "/help/tickets/:path*",
    "/hi/account/:path*",
    "/hi/checkout/:path*",
    "/hi/orders/:path*",
    "/hi/pay/:path*",
    "/hi/cart/:path*",
    "/hi/help/new/:path*",
    "/hi/help/tickets/:path*",
  ],
};
