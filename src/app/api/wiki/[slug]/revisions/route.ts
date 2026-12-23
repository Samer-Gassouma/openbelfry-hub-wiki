import { NextRequest, NextResponse } from "next/server";

import { errorJson, NO_STORE } from "@/lib/api-helpers";
import { getWikiPageBySlug, listWikiRevisions } from "@/lib/db";
import { ensurePgHydrated } from "@/lib/pg";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/** GET /api/wiki/[slug]/revisions — revision history for a wiki page. */
export async function GET(_request: NextRequest, context: RouteContext) {
  await ensurePgHydrated();
  const { slug } = await context.params;
  const page = getWikiPageBySlug(slug);
  if (!page) {
    return errorJson(404, "not_found", `Wiki page "${slug}" was not found.`);
  }
  const revisions = listWikiRevisions(page.id);
  return NextResponse.json(
    { page_id: page.id, slug: page.slug, revisions },
    { status: 200, headers: NO_STORE },
  );
}
