import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getRequestAuth,
  NO_STORE,
  pickField,
  readJsonObject,
  toTrimmedString,
} from "@/lib/api-helpers";
import { listCategories } from "@/lib/curator";
import { actorLabelForSession, createCategory } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/categories — list curated categories. */
export async function GET() {
  return NextResponse.json({ categories: listCategories() }, { status: 200, headers: NO_STORE });
}

/** POST /api/categories — create a curated category (host/admin only). */
export async function POST(request: NextRequest) {
  const auth = getRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageRooms) {
    return errorJson(403, "forbidden", "Only hosts and admins can manage categories.");
  }

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const name = toTrimmedString(body.name)?.trim();
  if (!name) {
    return errorJson(400, "invalid_name", "Category name is required.");
  }

  const spaceRaw = pickField(body, "spaceId", "space_id");
  const spaceId =
    spaceRaw === null
      ? null
      : typeof spaceRaw === "string"
        ? spaceRaw.trim() || null
        : undefined;

  const category = createCategory(
    {
      name,
      description: toTrimmedString(body.description) ?? "",
      color: toTrimmedString(body.color)?.trim() || undefined,
      icon: toTrimmedString(body.icon)?.trim() || undefined,
      spaceId,
    },
    actorLabelForSession(auth.session),
  );

  return NextResponse.json({ category }, { status: 201, headers: NO_STORE });
}
