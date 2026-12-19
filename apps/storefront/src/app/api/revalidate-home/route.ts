import "server-only";
import { createClient } from "@supabase/supabase-js";
import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { homeRevalidateOrigins, supabaseEnv } from "../../../lib/env";

// The admin app calls this after a banner or collection is saved, so the home page shows the change at once instead of after the cache minute.
// There is no shared secret: the caller sends its own session token and this route asks the database "does this token hold cms.edit?"
// (api.has_permission, which also needs the 2FA level for platform roles). Only then is the one tag `cms:home` expired. The tag holds the banners and
// every rail's cards (see features/home-cms/api.ts). Cross-origin calls are accepted only from HOME_REVALIDATE_ORIGINS.
// Answers: 204 done, 401 no token, 403 not allowed (origin or permission), 502 the permission check could not be made.

function cors(origin: string | null, allowed: string[]): Record<string, string> {
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export async function OPTIONS(request: NextRequest) {
  const headers = cors(request.headers.get("origin"), homeRevalidateOrigins());
  return new NextResponse(null, { status: Object.keys(headers).length ? 204 : 403, headers });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const allowed = homeRevalidateOrigins();
  const headers = cors(origin, allowed);
  // A browser call from an origin that is not listed is refused; a call with no Origin header (a server) still has to prove cms.edit below.
  if (origin && Object.keys(headers).length === 0) {
    return NextResponse.json({ error: "origin_not_allowed" }, { status: 403 });
  }
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers });

  try {
    const { url, publishableKey } = supabaseEnv();
    const client = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data, error } = await client.schema("api").rpc("has_permission", { p_key: "cms.edit" });
    if (error) {
      // An expired or invalid token is the caller's problem; anything else is ours.
      const bad = /jwt|token|expired|invalid/i.test(error.message);
      return NextResponse.json(
        { error: bad ? "unauthorized" : "check_failed" },
        { status: bad ? 401 : 502, headers },
      );
    }
    if (data !== true) return NextResponse.json({ error: "forbidden" }, { status: 403, headers });
    revalidateTag("cms:home", { expire: 0 });
    return new NextResponse(null, { status: 204, headers });
  } catch (e) {
    console.error("revalidate-home failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "check_failed" }, { status: 502, headers });
  }
}
