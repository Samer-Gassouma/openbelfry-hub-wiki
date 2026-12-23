import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  readJsonObject,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { assistTextPost } from "@/lib/smart-post";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** POST /api/posts/assist — suggest a title, summary, and related posts for a text draft. */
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

  const contentRaw = body.content ?? body.text ?? body.body ?? body.markdown;
  const content = typeof contentRaw === "string" ? contentRaw.trim() : "";
  if (!content) {
    return errorJson(400, "invalid_input", "content is required.");
  }

  const title = optionalString(body.title);
  const roomId = optionalString(body.roomId ?? body.room_id) ?? null;
  const mediaNamesRaw = body.mediaNames ?? body.media_names;
  const mediaNames = Array.isArray(mediaNamesRaw)
    ? mediaNamesRaw.filter((name): name is string => typeof name === "string")
    : [];

  try {
    const result = await assistTextPost({
      content,
      title,
      mediaNames,
      roomId,
    });
    await flushPgWrites();
    return NextResponse.json(
      {
        title: result.title,
        summary: result.summary,
        related_posts: result.related_posts,
      },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    return errorJson(
      500,
      "assist_failed",
      error instanceof Error ? error.message : "Could not draft post assistance.",
    );
  }
}
