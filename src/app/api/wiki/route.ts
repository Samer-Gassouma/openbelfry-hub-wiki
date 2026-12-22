import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getRequestAuth,
  NO_STORE,
  readJsonObject,
  slugify,
} from "@/lib/api-helpers";
import {
  createWikiPage,
  getWikiPageBySlug,
  isEntryType,
  listWikiPages,
  type EntryType,
} from "@/lib/db";
import { countThreadsByParentSlug } from "@/lib/db";
import { upsertWikiPageInQdrant } from "@/lib/qdrant";
import type { BelfrySession } from "@/lib/types";
import { parsedFieldsToInput, parseWikiBody } from "@/lib/wiki-input";

export const dynamic = "force-dynamic";

function authorFromSession(session: BelfrySession): { pubkey: string; name: string } {
  const profileName = session.profile.displayName ?? session.profile.name ?? null;
  return {
    pubkey: session.pubkey,
    name: profileName?.trim() || session.nip05 || session.npub.slice(0, 16),
  };
}

/** GET /api/wiki?category=&room_id=&status=&type=&parent= — list wiki pages. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const category = params.get("category")?.trim() || undefined;
  const roomId = (params.get("room_id") ?? params.get("roomId"))?.trim() || undefined;
  const status = params.get("status")?.trim() || undefined;
  const typeRaw = params.get("type")?.trim() || undefined;
  const parentRaw = params.get("parent")?.trim() || undefined;

  let entryType: EntryType | undefined;
  let topLevel = false;
  if (typeRaw && typeRaw !== "all") {
    if (!isEntryType(typeRaw)) {
      return errorJson(400, "invalid_type", "type must be one of: post, wiki, blog, thread.");
    }
    if (typeRaw === "thread") {
      entryType = "thread";
    } else {
      // 'post' | 'wiki' | 'blog' are all top-level posts; return the unified list.
      topLevel = true;
    }
  }

  const pages = listWikiPages({
    category,
    roomId,
    status,
    entryType,
    ...(topLevel ? { topLevel: true } : {}),
    ...(parentRaw ? { parentSlug: parentRaw } : {}),
  });
  const threadCounts = countThreadsByParentSlug();
  const withCounts = pages.map((page) => ({
    ...page,
    threadCount: threadCounts[page.slug] ?? 0,
  }));
  return NextResponse.json({ pages: withCounts }, { status: 200, headers: NO_STORE });
}

/** POST /api/wiki — create a wiki page + revision v1 + Qdrant upsert (member+). */
export async function POST(request: NextRequest) {
  const auth = getRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", "Only members, hosts, and admins can create wiki pages.");
  }

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const parsed = parseWikiBody(body);
  if (parsed.error) {
    return errorJson(400, "invalid_input", parsed.error);
  }

  const author = authorFromSession(auth.session);
  const authorName = typeof body.authorName === "string" && body.authorName.trim()
    ? body.authorName.trim()
    : typeof body.author_name === "string" && body.author_name.trim()
      ? body.author_name.trim()
      : author.name;

  if (!parsed.fields.title || !parsed.fields.category) {
    return errorJson(400, "invalid_input", "title and category are required.");
  }

  const input = parsedFieldsToInput(parsed.fields, { pubkey: author.pubkey, name: authorName });
  if (!input) {
    return errorJson(400, "invalid_input", "title and category are required.");
  }
  input.slug = input.slug || slugify(input.title);

  if (getWikiPageBySlug(input.slug)) {
    return errorJson(409, "slug_exists", `A wiki page with slug "${input.slug}" already exists.`);
  }

  try {
    const page = createWikiPage(input);
    try {
      await upsertWikiPageInQdrant(page);
    } catch {
      // Qdrant may be temporarily unavailable; SQLite is the source of truth.
    }
    return NextResponse.json({ page }, { status: 201, headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create wiki page.";
    if (/UNIQUE constraint failed/i.test(message)) {
      return errorJson(409, "slug_exists", "A wiki page with that slug already exists.");
    }
    return errorJson(500, "create_failed", message);
  }
}
