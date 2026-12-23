import { NextRequest, NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api-helpers";
import { getWikiPageById, getWikiPageBySlug, listWikiPages, type WikiPage } from "@/lib/db";
import { ensurePgHydrated } from "@/lib/pg";
import {
  countWikiEntries,
  ensureQdrantCollections,
  searchWikiEntries,
  syncAllPagesToQdrant,
} from "@/lib/qdrant";

export const dynamic = "force-dynamic";

export interface SearchResultItem extends WikiPage {
  score: number;
}

function sqliteFallback(
  query: string,
  filters: { category?: string; roomId?: string },
): SearchResultItem[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];

  const pages = listWikiPages({
    category: filters.category,
    roomId: filters.roomId,
    status: "published",
  });

  const scored: SearchResultItem[] = [];
  for (const page of pages) {
    const haystack = [
      page.title,
      page.summary,
      page.markdownBody,
      page.category,
      page.stewardContact,
      ...page.rules,
      ...page.highlights.map((highlight) => `${highlight.label} ${highlight.note ?? ""}`),
    ]
      .join(" ")
      .toLowerCase();
    if (!terms.every((term) => haystack.includes(term))) continue;

    const title = page.title.toLowerCase();
    const summary = page.summary.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (title.includes(term)) score += 3;
      if (summary.includes(term)) score += 2;
      if (haystack.includes(term)) score += 1;
    }
    scored.push({ ...page, score });
  }
  return scored.sort((a, b) => b.score - a.score);
}

/**
 * GET /api/search?q=&category=&room_id=
 *
 * Runs Qdrant semantic search (syncing pages first if the collection is empty)
 * and enriches matches with SQLite pages. Falls back to SQLite LIKE search if
 * Qdrant is temporarily unreachable.
 */
export async function GET(request: NextRequest) {
  await ensurePgHydrated();
  const params = request.nextUrl.searchParams;
  const query = params.get("q")?.trim() ?? "";
  const category = params.get("category")?.trim() || undefined;
  const roomId = (params.get("room_id") ?? params.get("roomId"))?.trim() || undefined;

  if (!query) {
    return NextResponse.json(
      { query: "", source: "qdrant", count: 0, results: [] },
      { status: 200, headers: NO_STORE },
    );
  }

  try {
    await ensureQdrantCollections();
    const count = await countWikiEntries();
    if (count === 0) {
      await syncAllPagesToQdrant();
    }

    const raw = await searchWikiEntries(query, {
      category,
      roomId,
      limit: 12,
    });

    const results: SearchResultItem[] = [];
    const seen = new Set<string>();
    for (const hit of raw) {
      const page =
        (hit.payload.page_id ? getWikiPageById(String(hit.payload.page_id)) : null) ??
        (hit.payload.slug ? getWikiPageBySlug(String(hit.payload.slug)) : null);
      if (!page) continue;
      if (category && page.category !== category) continue;
      if (roomId && page.roomId !== roomId) continue;
      if (seen.has(page.id)) continue;
      seen.add(page.id);
      results.push({ ...page, score: Math.round(hit.score * 1000) / 1000 });
    }

    return NextResponse.json(
      { query, source: "qdrant", count: results.length, results },
      { status: 200, headers: NO_STORE },
    );
  } catch {
    const results = sqliteFallback(query, { category, roomId });
    return NextResponse.json(
      { query, source: "sqlite-fallback", count: results.length, results },
      { status: 200, headers: NO_STORE },
    );
  }
}
