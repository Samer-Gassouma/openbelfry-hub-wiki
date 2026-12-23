import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  pickField,
  readJsonObject,
  toTrimmedString,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import {
  actorLabelForSession,
  deleteCategory,
  getCategory,
  updateCategory,
  type CategoryPatch,
} from "@/lib/taxonomy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

function parseSpaceId(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === "string") return value.trim() || null;
  return undefined;
}

export async function GET(_request: NextRequest, context: RouteContext) {
  await ensurePgHydrated();
  const { id } = await context.params;
  const category = getCategory(id);
  if (!category) {
    return errorJson(404, "not_found", `Category "${id}" was not found.`);
  }
  return NextResponse.json({ category }, { status: 200, headers: NO_STORE });
}

/** PATCH /api/categories/[id] — update a curated category (host/admin only). */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const patch: CategoryPatch = {};
  const name = toTrimmedString(body.name);
  if (name !== undefined) {
    if (!name.trim()) {
      return errorJson(400, "invalid_name", "Category name cannot be empty.");
    }
    patch.name = name.trim();
  }
  const description = toTrimmedString(body.description);
  if (description !== undefined) patch.description = description;

  const spaceRaw = pickField(body, "spaceId", "space_id");
  if (spaceRaw !== undefined) {
    const parsedSpace = parseSpaceId(spaceRaw);
    if (parsedSpace !== undefined) patch.spaceId = parsedSpace;
  }

  const color = toTrimmedString(body.color)?.trim();
  if (color) patch.color = color;
  const icon = toTrimmedString(body.icon)?.trim();
  if (icon) patch.icon = icon;

  if (Object.keys(patch).length === 0) {
    return errorJson(400, "no_fields", "No updatable category fields were provided.");
  }

  const { id } = await context.params;
  const category = updateCategory(id, patch, actorLabelForSession(auth.session));
  if (!category) {
    return errorJson(404, "not_found", `Category "${id}" was not found.`);
  }
  await flushPgWrites();
  return NextResponse.json({ category }, { status: 200, headers: NO_STORE });
}

/** DELETE /api/categories/[id] — delete a category, optionally reassigning posts. */
export async function DELETE(request: NextRequest, context: RouteContext) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const { id } = await context.params;

  let reassignTo = request.nextUrl.searchParams.get("reassignTo") ?? undefined;
  if (!reassignTo) {
    const body = await readJsonObject(request);
    if (body) {
      const raw = pickField(body, "reassignTo", "reassign_to", "reassignToCategoryId");
      if (typeof raw === "string") reassignTo = raw.trim() || undefined;
    }
  }

  const result = deleteCategory(id, reassignTo, actorLabelForSession(auth.session));
  if (!result) {
    return errorJson(404, "not_found", `Category "${id}" was not found.`);
  }
  await flushPgWrites();
  return NextResponse.json(
    { deleted: true, id: result.id, unlinkedPosts: result.unlinkedPosts },
    { status: 200, headers: NO_STORE },
  );
}
