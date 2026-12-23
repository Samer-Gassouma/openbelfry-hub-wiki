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
import { deleteRoom, getRoom, updateRoom, type RoomInput } from "@/lib/db";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { actorLabelForSession, logSpaceAction } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, context: RouteContext) {
  await ensurePgHydrated();
  const { id } = await context.params;
  const space = getRoom(id);
  if (!space) {
    return errorJson(404, "not_found", `Space "${id}" was not found.`);
  }
  return NextResponse.json({ space }, { status: 200, headers: NO_STORE });
}

/** PATCH /api/spaces/[id] — update a space (host/admin only). */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageRooms) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const { id } = await context.params;
  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const patch: Partial<RoomInput> = {};
  const name = toTrimmedString(body.name);
  if (name !== undefined) {
    if (!name.trim()) return errorJson(400, "invalid_name", "Space name cannot be empty.");
    patch.name = name.trim();
  }
  const description = toTrimmedString(body.description);
  if (description !== undefined) patch.description = description;

  const floor = toFiniteNumber(body.floor);
  if (floor !== undefined) patch.floor = floor;

  const zoneType = toTrimmedString(pickField(body, "zoneType", "zone_type"));
  if (zoneType !== undefined) patch.zoneType = zoneType.trim() || "indoor";

  for (const key of ["x", "y", "z", "width", "depth"] as const) {
    const value = toFiniteNumber(body[key]);
    if (value !== undefined) patch[key] = value;
  }

  const color = toTrimmedString(body.color);
  if (color !== undefined && color.trim()) patch.color = color.trim();

  const scanRaw = pickField(body, "scanGlbUrl", "scan_glb_url");
  if (scanRaw === null) {
    patch.scanGlbUrl = null;
  } else if (typeof scanRaw === "string") {
    patch.scanGlbUrl = scanRaw.trim() || null;
  }

  if (Object.keys(patch).length === 0) {
    return errorJson(400, "no_fields", "No updatable space fields were provided.");
  }

  const space = updateRoom(id, patch);
  if (!space) {
    return errorJson(404, "not_found", `Space "${id}" was not found.`);
  }

  logSpaceAction(
    "edit_space",
    space.id,
    space.name,
    `Updated space "${space.name}" via the hub spaces API.`,
    actorLabelForSession(auth.session),
  );
  await flushPgWrites();

  return NextResponse.json({ space }, { status: 200, headers: NO_STORE });
}

/** DELETE /api/spaces/[id] — delete a space and unlink posts/categories. */
export async function DELETE(request: NextRequest, context: RouteContext) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageRooms) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const { id } = await context.params;
  const existing = getRoom(id);
  if (!existing) {
    return errorJson(404, "not_found", `Space "${id}" was not found.`);
  }

  const result = deleteRoom(id);
  if (!result.deleted) {
    return errorJson(404, "not_found", `Space "${id}" was not found.`);
  }

  logSpaceAction(
    "delete_space",
    id,
    existing.name,
    `Deleted space "${existing.name}" (${result.unlinkedPosts} post${result.unlinkedPosts === 1 ? "" : "s"} and ${result.unlinkedCategories} categor${result.unlinkedCategories === 1 ? "y" : "ies"} unlinked).`,
    actorLabelForSession(auth.session),
  );
  await flushPgWrites();

  return NextResponse.json(
    {
      deleted: true,
      id,
      unlinkedPosts: result.unlinkedPosts,
      unlinkedCategories: result.unlinkedCategories,
    },
    { status: 200, headers: NO_STORE },
  );
}
