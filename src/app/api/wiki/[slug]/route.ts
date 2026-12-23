import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  readJsonObject,
  slugify,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import {
  getWikiPageBySlug,
  listThreadsByParentSlug,
  listWikiPages,
  updateWikiPage,
  type WikiPage,
  type WikiPagePatch,
} from "@/lib/db";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { upsertWikiPageInQdrant } from "@/lib/qdrant";
import { parseWikiBody } from "@/lib/wiki-input";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

interface RelatedPageMeta {
  slug: string;
  title: string;
  category: string;
  summary: string;
  entryType: string;
}

function relatedMeta(page: WikiPage): RelatedPageMeta {
  return {
    slug: page.slug,
    title: page.title,
    category: page.category,
    summary: page.summary,
    entryType: page.entryType,
  };
}

/** GET /api/wiki/[slug] — fetch a page with its threads and related pages. */
export async function GET(_request: NextRequest, context: RouteContext) {
  await ensurePgHydrated();
  const { slug } = await context.params;
  const page = getWikiPageBySlug(slug);
  if (!page) {
    return errorJson(404, "not_found", `Wiki page "${slug}" was not found.`);
  }

  const threads = listThreadsByParentSlug(page.slug);
  const parentPage = page.parentSlug ? getWikiPageBySlug(page.parentSlug) : null;
  const relatedPages: RelatedPageMeta[] = [];
  const seen = new Set<string>([page.slug]);
  if (parentPage) seen.add(parentPage.slug);

  for (const relatedSlug of page.relatedSlugs) {
    if (seen.has(relatedSlug)) continue;
    const related = getWikiPageBySlug(relatedSlug);
    if (!related) continue;
    seen.add(related.slug);
    relatedPages.push(relatedMeta(related));
  }

  // Backlinks: pages that explicitly list this page in their related_slugs.
  const allPages = listWikiPages();
  for (const candidate of allPages) {
    if (seen.has(candidate.slug)) continue;
    if (!candidate.relatedSlugs.includes(page.slug)) continue;
    seen.add(candidate.slug);
    relatedPages.push(relatedMeta(candidate));
  }

  return NextResponse.json(
    { page, threads, relatedPages, parentPage },
    { status: 200, headers: NO_STORE },
  );
}

/** PATCH /api/wiki/[slug] — update page + create a new revision + Qdrant upsert (member+). */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const { slug } = await context.params;
  const existing = getWikiPageBySlug(slug);
  if (!existing) {
    return errorJson(404, "not_found", `Wiki page "${slug}" was not found.`);
  }

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const parsed = parseWikiBody(body);
  if (parsed.error) {
    return errorJson(400, "invalid_input", parsed.error);
  }

  const patch: WikiPagePatch = { ...parsed.fields };
  if (patch.slug && patch.slug !== existing.slug) {
    const nextSlug = slugify(patch.slug);
    if (nextSlug !== existing.slug && getWikiPageBySlug(nextSlug)) {
      return errorJson(409, "slug_exists", `A wiki page with slug "${nextSlug}" already exists.`);
    }
    patch.slug = nextSlug;
  }

  if (typeof body.authorName === "string" && body.authorName.trim()) {
    patch.authorName = body.authorName.trim();
  } else if (typeof body.author_name === "string" && body.author_name.trim()) {
    patch.authorName = body.author_name.trim();
  } else {
    const profileName = auth.session.profile.displayName ?? auth.session.profile.name ?? null;
    patch.authorName =
      profileName?.trim() || auth.session.nip05 || auth.session.npub.slice(0, 16);
  }
  patch.authorPubkey = auth.session.pubkey;

  if (Object.keys(parsed.fields).length === 0 && !patch.authorName) {
    return errorJson(400, "no_fields", "No updatable page fields were provided.");
  }

  try {
    const page = updateWikiPage(slug, patch);
    if (!page) {
      return errorJson(404, "not_found", `Wiki page "${slug}" was not found.`);
    }
    await flushPgWrites();
    try {
      await upsertWikiPageInQdrant(page);
    } catch {
      // Qdrant may be temporarily unavailable; SQLite is the source of truth.
    }
    return NextResponse.json({ page }, { status: 200, headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update wiki page.";
    if (/UNIQUE constraint failed/i.test(message)) {
      return errorJson(409, "slug_exists", "A wiki page with that slug already exists.");
    }
    return errorJson(500, "update_failed", message);
  }
}
