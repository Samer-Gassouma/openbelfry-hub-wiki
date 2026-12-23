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
import { createInventoryCategory, listInventoryCategories } from "@/lib/inventory";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/inventory/categories — list inventory categories (public). */
export async function GET() {
  await ensurePgHydrated();
  return NextResponse.json(
    { categories: listInventoryCategories() },
    { status: 200, headers: NO_STORE },
  );
}

/** POST /api/inventory/categories — create an inventory category (editor/host/admin). */
export async function POST(request: NextRequest) {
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

  await flushPgWrites();
  return NextResponse.json({ category }, { status: 201, headers: NO_STORE });
}
