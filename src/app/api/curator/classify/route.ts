import { NextRequest, NextResponse } from "next/server";

import { errorJson, NO_STORE, readJsonObject } from "@/lib/api-helpers";
import { classifyAndCuratePost } from "@/lib/curator";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function deriveTitle(content: string): string {
  const firstLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  const base = (firstLine ?? content).trim().slice(0, 80);
  return base || "Untitled post";
}

/** POST /api/curator/classify — classify a post into a space and category. */
export async function POST(request: NextRequest) {
  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const contentRaw = body.content ?? body.body ?? body.markdown ?? body.text;
  const content = optionalString(contentRaw) ?? "";
  const titleInput = optionalString(body.title);
  if (!titleInput && !content) {
    return errorJson(400, "invalid_input", "title or content is required.");
  }
  const title = titleInput ?? deriveTitle(content);
  const summary = optionalString(body.summary);
  const postSlug = optionalString(body.postSlug ?? body.post_slug ?? body.slug);
  const apply = body.apply === true;

  try {
    const result = await classifyAndCuratePost({
      title,
      summary,
      content,
      postSlug,
      apply,
    });
    return NextResponse.json(result, { status: 200, headers: NO_STORE });
  } catch (error) {
    return errorJson(
      500,
      "classify_failed",
      error instanceof Error ? error.message : "Could not classify post.",
    );
  }
}
