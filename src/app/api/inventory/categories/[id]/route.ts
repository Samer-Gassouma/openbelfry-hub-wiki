import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  pickField,
  readJsonObject,
  toFiniteNumber,
  toTrimmedString,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import {
  deleteInventoryCategory,
  updateInventoryCategory,
  type InventoryCategoryPatch,
} from "@/lib/inventory";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** PATCH /api/inventory/categories/[id] — update an inventory category (host/admin only). */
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

  const patch: InventoryCategoryPatch = {};
  const name = toTrimmedString(body.name);
  if (name !== undefined) {
    if (!name.trim()) {
      return errorJson(400, "invalid_name", "Category name cannot be empty.");
    }
    patch.name = name.trim();
  }
  const slug = toTrimmedString(body.slug);
  if (slug !== undefined && slug.trim()) patch.slug = slug.trim();
  const description = toTrimmedString(body.description);
  if (description !== undefined) patch.description = description;
  const icon = toTrimmedString(body.icon)?.trim();
  if (icon) patch.icon = icon;
  const color = toTrimmedString(body.color)?.trim();
  if (color) patch.color = color;
  const sortOrder = toFiniteNumber(pickField(body, "sortOrder", "sort_order"));
  if (sortOrder !== undefined) patch.sortOrder = sortOrder;

  if (Object.keys(patch).length === 0) {
    return errorJson(400, "no_fields", "No updatable category fields were provided.");
  }

  const { id } = await context.params;
  const category = updateInventoryCategory(id, patch);
  if (!category) {
    return errorJson(404, "not_found", `Inventory category "${id}" was not found.`);
  }
  await flushPgWrites();
  return NextResponse.json({ category }, { status: 200, headers: NO_STORE });
}

/** DELETE /api/inventory/categories/[id] — delete an inventory category and its items (editor/host/admin). */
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
  const deleted = deleteInventoryCategory(id);
  if (!deleted) {
    return errorJson(404, "not_found", `Inventory category "${id}" was not found.`);
  }
  await flushPgWrites();
  return NextResponse.json({ deleted: true, id }, { status: 200, headers: NO_STORE });
}
