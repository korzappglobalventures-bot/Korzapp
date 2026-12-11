import { NextResponse, type NextRequest } from "next/server";
import { suggest } from "../../../../features/search/api";
import { MIN_SUGGEST_LENGTH, normalizeQuery } from "../../../../features/search/params";

// Autocomplete endpoint for the header search box: GET /api/search/suggest?q=di
// Public and anonymous. A failure answers 502 with no suggestions: the box then simply shows
// none (autocomplete is a convenience; the real search page has its own error state).
export async function GET(request: NextRequest) {
  const q = normalizeQuery(request.nextUrl.searchParams.get("q") ?? "");
  if (Array.from(q).length < MIN_SUGGEST_LENGTH) {
    return NextResponse.json({ suggestions: [] });
  }
  try {
    const suggestions = await suggest(q);
    return NextResponse.json(
      { suggestions },
      { headers: { "Cache-Control": "public, max-age=30" } },
    );
  } catch (e) {
    console.error("suggest failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ suggestions: [], error: "unavailable" }, { status: 502 });
  }
}
