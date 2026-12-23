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
import { createRoom, getRoom, listRooms } from "@/lib/db";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { actorLabelForSession, logSpaceAction } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/spaces — list spaces (rooms and outdoor zones). */
export async function GET() {
  await ensurePgHydrated();
  return NextResponse.json({ spaces: listRooms() }, { status: 200, headers: NO_STORE });
}

/** POST /api/spaces — create a space (editor/host/admin). */
export async function POST(request: NextRequest) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageRooms) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const name = toTrimmedString(body.name)?.trim();
  if (!name) {
    return errorJson(400, "invalid_name", "Space name is required.");
  }

  const idRaw = toTrimmedString(pickField(body, "id"))?.trim();
  if (idRaw) {
    if (!/^[a-z0-9][a-z0-9-_]*$/i.test(idRaw)) {
      return errorJson(
        400,
        "invalid_id",
        "Space id may contain only letters, digits, dashes, and underscores.",
      );
    }
    if (getRoom(idRaw)) {
      return errorJson(409, "space_exists", `Space "${idRaw}" already exists.`);
    }
  }

  try {
    const space = createRoom({
      id: idRaw,
      name,
      floor: toFiniteNumber(pickField(body, "floor")),
      zoneType: toTrimmedString(pickField(body, "zoneType", "zone_type"))?.trim() || undefined,
      description: toTrimmedString(body.description) ?? "",
      x: toFiniteNumber(body.x),
      y: toFiniteNumber(body.y),
      z: toFiniteNumber(body.z),
      width: toFiniteNumber(body.width),
      depth: toFiniteNumber(body.depth),
      color: toTrimmedString(body.color)?.trim() || undefined,
      scanGlbUrl:
        pickField(body, "scanGlbUrl", "scan_glb_url") === null
          ? null
          : toTrimmedString(pickField(body, "scanGlbUrl", "scan_glb_url")),
    });

    logSpaceAction(
      "create_space",
      space.id,
      space.name,
      `Created space "${space.name}" via the hub spaces API.`,
      actorLabelForSession(auth.session),
    );

    await flushPgWrites();
    return NextResponse.json({ space }, { status: 201, headers: NO_STORE });
  } catch (error) {
    return errorJson(
      500,
      "create_failed",
      error instanceof Error ? error.message : "Could not create space.",
    );
  }
}
