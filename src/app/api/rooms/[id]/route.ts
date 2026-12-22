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
import { getRoom, updateRoom, type RoomInput } from "@/lib/db";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const room = getRoom(id);
  if (!room) {
    return errorJson(404, "not_found", `Room "${id}" was not found.`);
  }
  return NextResponse.json({ room }, { status: 200, headers: NO_STORE });
}

/**
 * PATCH /api/rooms/[id] — update room metadata and spatial coordinates
 * (host/admin only). Supports scan_glb_url, coordinates, name, and description.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = getRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageRooms) {
    return errorJson(403, "forbidden", "Only hosts and admins can manage rooms.");
  }

  const { id } = await context.params;
  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const patch: Partial<RoomInput> = {};
  const name = toTrimmedString(body.name);
  if (name !== undefined) {
    if (!name.trim()) return errorJson(400, "invalid_name", "Room name cannot be empty.");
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
    return errorJson(400, "no_fields", "No updatable room fields were provided.");
  }

  const room = updateRoom(id, patch);
  if (!room) {
    return errorJson(404, "not_found", `Room "${id}" was not found.`);
  }

  return NextResponse.json({ room }, { status: 200, headers: NO_STORE });
}
