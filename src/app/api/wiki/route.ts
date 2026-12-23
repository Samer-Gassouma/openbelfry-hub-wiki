import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  pickField,
  readJsonObject,
  slugify,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import {
  countThreadsByParentSlug,
  createWikiPage,
  getRoom,
  getWikiPageBySlug,
  isEntryType,
  listWikiPages,
  type EntryType,
} from "@/lib/db";
import { classifyAndCuratePost, listCategories } from "@/lib/curator";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { upsertWikiPageInQdrant } from "@/lib/qdrant";
import type { BelfrySession } from "@/lib/types";
import { parsedFieldsToInput, parseWikiBody } from "@/lib/wiki-input";

export const dynamic = "force-dynamic";

const AUTO_VALUE = "__auto__";

function authorFromSession(session: BelfrySession): { pubkey: string; name: string } {
  const profileName = session.profile.displayName ?? session.profile.name ?? null;
  return {
    pubkey: session.pubkey,
    name: profileName?.trim() || session.nip05 || session.npub.slice(0, 16),
  };
}

function isAutoValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed === "" || trimmed === AUTO_VALUE;
}

/** GET /api/wiki?category=&category_id=&room_id=&status=&type=&parent= — list wiki pages. */
export async function GET(request: NextRequest) {
  await ensurePgHydrated();
  const params = request.nextUrl.searchParams;
  const category = params.get("category")?.trim() || undefined;
  const categoryId =
    (params.get("categoryId") ?? params.get("category_id"))?.trim() || undefined;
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
    categoryId,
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
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const rawBody = await readJsonObject(request);
  if (!rawBody) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }
  const body: Record<string, unknown> = { ...rawBody };

  const rawCategoryId = pickField(body, "categoryId", "category_id");
  const categoryIdAuto = isAutoValue(rawCategoryId);
  const rawRoomId = pickField(body, "roomId", "room_id");
  const roomIdAuto = isAutoValue(rawRoomId);

  // Normalise explicit "Auto" markers so legacy validation (which requires a
  // category string) and the room lookup do not choke on "__auto__".
  if (
    typeof body.category === "string" &&
    (body.category.trim() === "" || body.category.trim() === AUTO_VALUE)
  ) {
    delete body.category;
  }
  if (categoryIdAuto) {
    if (body.categoryId !== undefined) delete body.categoryId;
    if (body.category_id !== undefined) delete body.category_id;
  } else if (typeof rawCategoryId === "string") {
    body.categoryId = rawCategoryId.trim();
    delete body.category_id;
  }
  if (roomIdAuto) {
    if (body.roomId !== undefined) delete body.roomId;
    if (body.room_id !== undefined) delete body.room_id;
  }

  const parsed = parseWikiBody(body);
  if (parsed.error) {
    return errorJson(400, "invalid_input", parsed.error);
  }
  if (!parsed.fields.title) {
    return errorJson(400, "invalid_input", "title is required.");
  }

  const author = authorFromSession(auth.session);
  const authorName = typeof body.authorName === "string" && body.authorName.trim()
    ? body.authorName.trim()
    : typeof body.author_name === "string" && body.author_name.trim()
      ? body.author_name.trim()
      : author.name;

  // Explicit category choices are validated and preserved as-is.
  let explicitCategory: { id: string; slug: string; name: string } | null = null;
  if (!categoryIdAuto) {
    const categories = listCategories();
    const found = categories.find((category) => category.id === parsed.fields.categoryId);
    if (!found) {
      return errorJson(
        400,
        "invalid_input",
        `Unknown categoryId "${String(rawCategoryId)}".`,
      );
    }
    explicitCategory = found;
    parsed.fields.categoryId = found.id;
    if (!parsed.fields.category) {
      parsed.fields.category = found.slug;
    }
  }

  // Auto-classify ONLY the fields the author left on Auto / omitted.
  let classification:
    | Awaited<ReturnType<typeof classifyAndCuratePost>>
    | null = null;
  if (categoryIdAuto || roomIdAuto) {
    try {
      classification = await classifyAndCuratePost({
        title: parsed.fields.title,
        summary: parsed.fields.summary ?? "",
        content: parsed.fields.markdownBody ?? "",
        apply: false,
      });
    } catch {
      classification = null;
    }
  }

  let resolvedCategoryId: string | null = explicitCategory?.id ?? null;
  let resolvedRoomId: string | null = parsed.fields.roomId ?? null;
  let legacyCategory = parsed.fields.category;

  if (categoryIdAuto && classification?.category) {
    resolvedCategoryId = classification.category.id;
    if (!legacyCategory) {
      legacyCategory =
        classification.category.slug ||
        (classification.category.name ? slugify(classification.category.name) : "") ||
        "general";
    }
  }
  if (roomIdAuto && classification?.space?.id && getRoom(classification.space.id)) {
    resolvedRoomId = classification.space.id;
  }
  if (!legacyCategory) {
    if (resolvedCategoryId) {
      const resolved = listCategories().find((category) => category.id === resolvedCategoryId);
      legacyCategory = resolved?.slug;
    }
    if (!legacyCategory) legacyCategory = "general";
  }

  const input = parsedFieldsToInput(
    {
      ...parsed.fields,
      category: legacyCategory,
      categoryId: resolvedCategoryId,
      roomId: resolvedRoomId,
    },
    { pubkey: author.pubkey, name: authorName },
  );
  if (!input) {
    return errorJson(400, "invalid_input", "title and category are required.");
  }
  input.slug = input.slug || slugify(input.title);

  if (getWikiPageBySlug(input.slug)) {
    return errorJson(409, "slug_exists", `A wiki page with slug "${input.slug}" already exists.`);
  }

  try {
    const page = createWikiPage(input);
    await flushPgWrites();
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
