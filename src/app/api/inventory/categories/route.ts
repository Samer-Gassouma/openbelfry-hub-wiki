import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getRequestAuth,
  NO_STORE,
  pickField,
  readJsonObject,
  toFiniteNumber,
  toTrimmedString,
} from "@/lib/api-helpers";
import { createInventoryCategory, listInventoryCategories } from "@/lib/inventory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/inventory/categories — list inventory categories (public). */
export async function GET() {
  return NextResponse.json(
    { categories: listInventoryCategories() },
    { status: 200, headers: NO_STORE },
  );
}

/** POST /api/inventory/categories — create an inventory category (host/admin only). */
export async function POST(request: NextRequest) {
  const auth = getRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageRooms) {
    return errorJson(403, "forbidden", "Only hosts and admins can manage inventory.");
  }

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const name = toTrimmedString(body.name)?.trim();
  if (!name) {
    return errorJson(400, "invalid_name", "Category name is required.");
  }

  const slug = toTrimmedString(body.slug)?.trim() || undefined;
  const description = toTrimmedString(body.description) ?? "";
  const icon = toTrimmedString(body.icon)?.trim() || undefined;
  const color = toTrimmedString(body.color)?.trim() || undefined;
  const sortOrder = toFiniteNumber(pickField(body, "sortOrder", "sort_order"));

  const category = createInventoryCategory({
    name,
    slug,
    description,
    icon,
    color,
    sortOrder,
  });

  return NextResponse.json({ category }, { status: 201, headers: NO_STORE });
}
