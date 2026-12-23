import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  readJsonObject,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { findRelatedPages } from "@/lib/related";

export const dynamic = "force-dynamic";

/**
 * POST /api/wiki/related — suggest existing pages related to a draft
 * title/summary/content, along with a suggested action (thread/link/new).
 */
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

  const title = typeof body.title === "string" ? body.title : undefined;
  const summary = typeof body.summary === "string" ? body.summary : undefined;
  const content =
    typeof body.content === "string"
      ? body.content
      : typeof body.content_markdown === "string"
        ? body.content_markdown
        : undefined;
  const excludeSlug = typeof body.excludeSlug === "string"
    ? body.excludeSlug.trim() || undefined
    : typeof body.exclude_slug === "string"
      ? body.exclude_slug.trim() || undefined
      : undefined;

  const result = await findRelatedPages({ title, summary, content, excludeSlug });
  await flushPgWrites();
  return NextResponse.json(result, { status: 200, headers: NO_STORE });
}
