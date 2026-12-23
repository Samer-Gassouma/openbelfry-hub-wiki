import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  parseRequiredRole,
  toFiniteNumber,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { classifyAndCuratePost } from "@/lib/curator";
import { isRateLimitOrQuotaError } from "@/lib/fallback-fetch";
import {
  getRoom,
  getUploadsDir,
  isEntryType,
  listRooms,
  listWikiPages,
  type EntryType,
  type WikiHighlight,
} from "@/lib/db";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { findRelatedPages } from "@/lib/related";
import type { HubRole } from "@/lib/types";
import { parseHighlights } from "@/lib/wiki-input";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_ANALYZE_BYTES = 250 * 1024 * 1024;
const INLINE_GEMINI_LIMIT_BYTES = 15 * 1024 * 1024;
const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com";

type MediaMode = "video" | "audio";

const VIDEO_MIME_TO_EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-matroska": "mkv",
  "video/ogg": "ogv",
  "video/x-m4v": "m4v",
};

const AUDIO_MIME_TO_EXT: Record<string, string> = {
  "audio/webm": "weba",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/opus": "opus",
};

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "mkv", "ogv", "m4v"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "ogg", "oga", "m4a", "aac", "opus", "flac", "weba"]);

const EXT_TO_MIME: Record<string, string> = {
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  ogv: "video/ogg",
  m4v: "video/x-m4v",
  weba: "audio/webm",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  wav: "audio/wav",
  aac: "audio/aac",
  flac: "audio/flac",
  opus: "audio/opus",
};

export interface MediaDraft {
  title: string;
  summary: string;
  content_markdown: string;
  category: string;
  room_id: string | null;
  required_role: HubRole;
  rules: string[];
  entry_type_suggestion: EntryType;
  video_highlights: WikiHighlight[];
}

interface GeminiRequestBodyContext {
  mode: MediaMode;
  fileName: string;
  entryType?: EntryType;
  parentSlug?: string | null;
}

function fileExtension(file: File): string {
  if (!file.name.includes(".")) return "";
  return file.name.split(".").pop()!.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function resolveMediaType(
  file: File,
  requestedMode: string | null,
): { mode: MediaMode; ext: string; mimeType: string } | { error: string; status: number } {
  const nameExt = fileExtension(file);
  const mime = (file.type || "").toLowerCase();

  let ext = "";
  if (mime && VIDEO_MIME_TO_EXT[mime]) ext = VIDEO_MIME_TO_EXT[mime];
  else if (mime && AUDIO_MIME_TO_EXT[mime]) ext = AUDIO_MIME_TO_EXT[mime];
  else if (VIDEO_EXTENSIONS.has(nameExt)) ext = nameExt;
  else if (AUDIO_EXTENSIONS.has(nameExt)) ext = nameExt === "jpeg" ? "jpg" : nameExt;
  else if (mime.startsWith("video/")) ext = nameExt || "mp4";
  else if (mime.startsWith("audio/")) ext = nameExt || "mp3";

  if (!ext) {
    return {
      error: "Only video and audio files are supported for media analysis.",
      status: 415,
    };
  }

  const isAudioMime = mime.startsWith("audio/") || AUDIO_MIME_TO_EXT[mime] !== undefined;
  const isVideoMime = mime.startsWith("video/") || VIDEO_MIME_TO_EXT[mime] !== undefined;
  const isAudioExt = AUDIO_EXTENSIONS.has(ext);

  let mode: MediaMode;
  if (requestedMode) {
    if (requestedMode !== "video" && requestedMode !== "audio") {
      return { error: 'mode must be "video" or "audio".', status: 400 };
    }
    mode = requestedMode;
  } else if (isAudioMime || (!isVideoMime && isAudioExt)) {
    mode = "audio";
  } else {
    mode = "video";
  }

  const mimeType =
    (mime.startsWith("video/") || mime.startsWith("audio/") ? mime : "") ||
    EXT_TO_MIME[ext] ||
    (mode === "audio" ? "audio/webm" : "video/mp4");

  return { mode, ext, mimeType };
}

function humanizeFilename(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "");
  const cleaned = base.replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "Untitled media note";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/** Normalizes entry-type suggestions to the unified post/sub-post model. */
function suggestedEntryType(value: unknown): "post" | "thread" | undefined {
  if (value === "thread") return "thread";
  if (value === "post" || value === "wiki" || value === "blog") return "post";
  return undefined;
}

function fallbackDraft(
  context: GeminiRequestBodyContext,
  mediaUrl: string,
  entryType?: EntryType,
): MediaDraft {
  const title = humanizeFilename(context.fileName);
  const kindLabel = context.mode === "video" ? "video" : "audio";
  const contentLines = [
    `# ${title}`,
    "",
    `> This is a structured fallback draft. Set \`GEMINI_API_KEY\` to enable live Gemini ${kindLabel} transcription and analysis.`,
    "",
    `## ${kindLabel === "video" ? "Video" : "Audio"} notes`,
    "",
    `- Source file: \`${context.fileName}\``,
    `- Uploaded media: [${mediaUrl}](${mediaUrl})`,
    `- Mode: ${context.mode}`,
    ...(context.parentSlug ? [`- Parent page: \`${context.parentSlug}\``] : []),
    "",
    "## Summary",
    "",
    "Add a short summary of what this recording covers and the key takeaways for hub members.",
    "",
    "## Steps & tips",
    "",
    "1. Describe the main topic shown or discussed.",
    "2. List practical steps, settings, or safety notes.",
    "3. Link related wiki pages and rooms on the hub map.",
  ];
  if (context.mode === "video") {
    contentLines.push(
      "",
      "## Highlights",
      "",
      "No AI-generated highlights yet. Set `GEMINI_API_KEY` and re-upload to get timestamped object highlights.",
    );
  }

  return {
    title,
    summary:
      context.mode === "video"
        ? `Draft notes for the uploaded walk-and-talk video "${context.fileName}". Live Gemini analysis is disabled in fallback mode.`
        : `Draft notes for the uploaded audio recording "${context.fileName}". Live Gemini analysis is disabled in fallback mode.`,
    content_markdown: contentLines.join("\n"),
    category: "general",
    room_id: null,
    required_role: "member",
    rules: [],
    entry_type_suggestion: suggestedEntryType(entryType) ?? "post",
    video_highlights: [],
  };
}

function buildGeminiPrompt(context: GeminiRequestBodyContext): string {
  const rooms = listRooms()
    .map((room) => `- ${room.id}: ${room.name} (${room.zoneType}) — ${room.description}`)
    .join("\n");
  const pages = listWikiPages({ status: "published" })
    .map(
      (page) =>
        `- ${page.slug} | ${page.title} | category=${page.category} | type=${page.entryType}`,
    )
    .join("\n");

  const kind = context.mode;
  const instructions =
    context.mode === "video"
      ? `You are analyzing a walk-and-talk VIDEO recording at a community hub and makerspace.
Identify the key objects, equipment, parts, or actions being shown or explained on screen.
For each key moment, return a highlight with start_sec/end_sec timestamps, a short label, a practical note, and a tight box_2d: a normalized bounding box [ymin, xmin, ymax, xmax] where every coordinate is an integer from 0 to 1000 relative to the video frame. Draw the box tightly around the main object or area being discussed — do not return the full frame [0, 0, 1000, 1000] unless the whole frame is genuinely the subject. Keep ymin < ymax and xmin < xmax.`
      : `You are analyzing an AUDIO recording at a community hub and makerspace.
Transcribe the spoken content accurately, then synthesize it into a clean, well-structured Markdown post or sub-post with useful headings, steps, rules, and takeaways.
Because this is audio only, video_highlights MUST be an empty array [].`;

  return `You are the Valley of the Commons Wiki assistant. Analyze the attached ${kind} and produce a structured draft entry for the Valley of the Commons community wiki at Commons Hub, Austria as strict JSON.

${instructions}

Hub rooms (use the most relevant room_id, or null if none applies):
${rooms || "(none configured)"}

Existing published wiki pages (use these slugs/titles to situate the draft; do not repeat unrelated content):
${pages || "(none yet)"}

Author hints:
- Requested entry type: ${suggestedEntryType(context.entryType) ?? "choose post or thread"}
- Parent page slug: ${context.parentSlug ?? "none"}
- Original filename: ${context.fileName}

Categories you may use: space, equipment, activity-inside, activity-outside, rule, guide, general.

Respond with ONLY a JSON object (no markdown fences, no commentary) with this exact shape:
{
  "title": string,
  "summary": string,
  "content_markdown": string,
  "category": string,
  "room_id": string | null,
  "required_role": "viewer" | "member" | "host" | "admin",
  "rules": string[],
  "entry_type_suggestion": "post" | "thread",
  "video_highlights": [
    {
      "start_sec": number,
      "end_sec": number,
      "label": string,
      "note": string,
      "box_2d": [ymin, xmin, ymax, xmax]
    }
  ]
}

Rules:
- content_markdown must be valid Markdown using ## headings and ### subheadings where useful.
- summary should be 1–2 sentences.
- rules must be concrete, short safety or usage rules (may be empty).
- entry_type_suggestion must be "post" for a new top-level post or "thread" for a sub-post under an existing page.
- video_highlights must be [] for audio; for video include the most useful moments with tight box_2d coordinates in the 0-1000 range.`;
}

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  // Prefer the contents of a fenced block when the model wraps its JSON.
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced && fenced[1].trim()) return fenced[1].trim();
  return trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}

/** Extracts the first balanced JSON object from arbitrary surrounding text. */
function extractFirstJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function parseGeminiJson(text: string): Record<string, unknown> {
  const cleaned = stripCodeFences(text);
  const candidates: string[] = [cleaned];
  const extracted = extractFirstJsonObject(cleaned);
  if (extracted && !candidates.includes(extracted)) candidates.push(extracted);
  const fromOriginal = extractFirstJsonObject(text);
  if (fromOriginal && !candidates.includes(fromOriginal)) candidates.push(fromOriginal);

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try the next candidate extraction.
    }
  }
  throw new Error("Gemini returned invalid JSON.");
}

function asTrimmedString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function sanitizeGeminiDraft(
  raw: Record<string, unknown>,
  context: GeminiRequestBodyContext,
  fallback: MediaDraft,
): MediaDraft {
  const title = asTrimmedString(raw.title) ?? fallback.title;
  const summary = asTrimmedString(raw.summary) ?? fallback.summary;
  const content =
    asTrimmedString(raw.content_markdown) ??
    asTrimmedString(raw.contentMarkdown) ??
    asTrimmedString(raw.markdown_body) ??
    asTrimmedString(raw.content) ??
    fallback.content_markdown;

  const category = asTrimmedString(raw.category) ?? "general";
  const roomRaw = raw.room_id ?? raw.roomId;
  const roomId =
    typeof roomRaw === "string" && roomRaw.trim() && getRoom(roomRaw.trim())
      ? roomRaw.trim()
      : null;
  const requiredRole = parseRequiredRole(raw.required_role ?? raw.requiredRole) ?? "viewer";

  const rules: string[] = [];
  if (Array.isArray(raw.rules)) {
    for (const item of raw.rules) {
      if (typeof item === "string" && item.trim()) rules.push(item.trim());
    }
  }

  const entryTypeSuggestion =
    suggestedEntryType(raw.entry_type_suggestion) ??
    suggestedEntryType(raw.entryTypeSuggestion) ??
    suggestedEntryType(context.entryType) ??
    "post";

  const videoHighlights =
    context.mode === "audio"
      ? []
      : parseHighlights(raw.video_highlights ?? raw.videoHighlights) ?? [];

  return {
    title,
    summary,
    content_markdown: content,
    category,
    room_id: roomId,
    required_role: requiredRole,
    rules,
    entry_type_suggestion: entryTypeSuggestion,
    video_highlights: videoHighlights,
  };
}

interface GeminiFileRef {
  name: string;
  uri: string;
  mimeType: string;
}

async function uploadGeminiFile(
  buffer: Uint8Array,
  mimeType: string,
  displayName: string,
  apiKey: string,
): Promise<GeminiFileRef> {
  const start = await fetch(`${GEMINI_API_BASE}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(buffer.byteLength),
      "X-Goog-Upload-Header-Content-Type": mimeType,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: displayName } }),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (!start.ok) {
    const body = await start.text().catch(() => "");
    throw new Error(`Gemini Files upload start failed: HTTP ${start.status} ${body.slice(0, 200)}`);
  }
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!uploadUrl) {
    throw new Error("Gemini Files upload did not return an upload URL.");
  }

  const uploadBody = new Uint8Array(buffer.byteLength);
  uploadBody.set(buffer);
  const uploaded = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Length": String(buffer.byteLength),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: uploadBody.buffer,
    cache: "no-store",
    signal: AbortSignal.timeout(180_000),
  });
  if (!uploaded.ok) {
    const body = await uploaded.text().catch(() => "");
    throw new Error(`Gemini Files upload failed: HTTP ${uploaded.status} ${body.slice(0, 200)}`);
  }
  const payload = (await uploaded.json()) as {
    file?: { name?: string; uri?: string; mimeType?: string; state?: string };
  };
  const file = payload.file;
  if (!file?.name || !file?.uri) {
    throw new Error("Gemini Files upload returned an incomplete file reference.");
  }

  let state = file.state;
  // Videos can be PROCESSING briefly before they are ready for generateContent.
  for (let attempt = 0; state && state !== "ACTIVE" && attempt < 20; attempt += 1) {
    if (state === "FAILED") throw new Error("Gemini Files processing failed.");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const statusRes = await fetch(`${GEMINI_API_BASE}/v1beta/${file.name}`, {
      method: "GET",
      headers: { "x-goog-api-key": apiKey },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!statusRes.ok) break;
    const statusPayload = (await statusRes.json()) as {
      name?: string;
      uri?: string;
      mimeType?: string;
      state?: string;
    };
    state = statusPayload.state;
  }

  return {
    name: file.name,
    uri: file.uri,
    mimeType: file.mimeType || mimeType,
  };
}

async function deleteGeminiFile(name: string, apiKey: string): Promise<void> {
  try {
    await fetch(`${GEMINI_API_BASE}/v1beta/${name}`, {
      method: "DELETE",
      headers: { "x-goog-api-key": apiKey },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Best-effort cleanup.
  }
}

async function analyzeWithGemini(
  buffer: Uint8Array,
  mimeType: string,
  context: GeminiRequestBodyContext,
  apiKey: string,
): Promise<Record<string, unknown>> {
  const prompt = buildGeminiPrompt(context);
  let remoteFile: GeminiFileRef | null = null;
  try {
    let mediaPart: Record<string, unknown>;
    if (buffer.byteLength <= INLINE_GEMINI_LIMIT_BYTES) {
      mediaPart = {
        inline_data: {
          mime_type: mimeType,
          data: Buffer.from(buffer).toString("base64"),
        },
      };
    } else {
      remoteFile = await uploadGeminiFile(buffer, mimeType, context.fileName, apiKey);
      mediaPart = {
        file_data: {
          mime_type: remoteFile.mimeType,
          file_uri: remoteFile.uri,
        },
      };
    }

    const response = await fetch(
      `${GEMINI_API_BASE}/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [mediaPart, { text: prompt }],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(45_000),
      },
    );
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      if (isRateLimitOrQuotaError(response.status, body)) {
        console.warn(
          `[media] Gemini analysis rate-limited/quota error (HTTP ${response.status}); falling back to local analysis.`,
        );
      }
      throw new Error(`Gemini generateContent failed: HTTP ${response.status} ${body.slice(0, 200)}`);
    }
    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const text = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("");
    if (!text.trim()) throw new Error("Gemini returned no content.");
    return parseGeminiJson(text);
  } finally {
    if (remoteFile) await deleteGeminiFile(remoteFile.name, apiKey);
  }
}

/**
 * POST /api/media/analyze — upload a video/audio walk-and-talk and get a
 * structured wiki/blog/thread draft plus related page matches (member+).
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

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorJson(400, "invalid_form", "Expected multipart/form-data.");
  }

  const fileValue = form.get("file");
  if (!(fileValue instanceof File)) {
    return errorJson(400, "missing_file", 'No file was provided in the "file" field.');
  }
  const file = fileValue;
  if (file.size === 0) {
    return errorJson(400, "empty_file", "The uploaded file is empty.");
  }
  if (file.size > MAX_ANALYZE_BYTES) {
    return errorJson(413, "file_too_large", "File exceeds the 250 MB media analysis limit.");
  }

  const requestedModeRaw = form.get("mode");
  const requestedMode =
    typeof requestedModeRaw === "string" && requestedModeRaw.trim()
      ? requestedModeRaw.trim().toLowerCase()
      : null;
  const resolved = resolveMediaType(file, requestedMode);
  if ("error" in resolved) {
    return errorJson(resolved.status, "unsupported_file_type", resolved.error);
  }
  const { mode, ext, mimeType } = resolved;

  const entryTypeRaw = form.get("entryType") ?? form.get("entry_type");
  let requestedEntryType: EntryType | undefined;
  if (typeof entryTypeRaw === "string" && entryTypeRaw.trim()) {
    const trimmedEntryType = entryTypeRaw.trim();
    if (!isEntryType(trimmedEntryType)) {
      return errorJson(400, "invalid_input", "entryType must be one of: post, wiki, blog, thread.");
    }
    requestedEntryType = trimmedEntryType;
  }

  const parentSlugRaw = form.get("parentSlug") ?? form.get("parent_slug");
  const parentSlug =
    typeof parentSlugRaw === "string" && parentSlugRaw.trim()
      ? parentSlugRaw.trim()
      : null;

  for (const field of ["lat", "lng", "altitude"]) {
    const raw = form.get(field);
    if (typeof raw === "string" && raw.trim()) {
      if (toFiniteNumber(raw.trim()) === undefined) {
        return errorJson(400, "invalid_input", `${field} must be a number.`);
      }
    }
  }

  const filename = `media-${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
  const uploadsDir = getUploadsDir();
  const destination = path.join(uploadsDir, filename);
  let buffer: Buffer;
  try {
    buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(destination, buffer);
  } catch (error) {
    return errorJson(
      500,
      "upload_failed",
      error instanceof Error ? error.message : "Could not save the uploaded media file.",
    );
  }

  const mediaUrl = `/api/uploads/${filename}`;
  const videoUrl = mode === "video" ? mediaUrl : null;
  const audioUrl = mode === "audio" ? mediaUrl : null;

  const context: GeminiRequestBodyContext = {
    mode,
    fileName: file.name || filename,
    entryType: requestedEntryType,
    parentSlug,
  };
  const fallback = fallbackDraft(context, mediaUrl, requestedEntryType);

  let aiMode: "gemini" | "fallback" = "fallback";
  let notice: string;
  let draft: MediaDraft = fallback;

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    notice =
      "AI analysis is in fallback mode. Set GEMINI_API_KEY in your environment to enable live Gemini video/audio transcription, object highlighting, and structured article generation.";
  } else {
    try {
      const raw = await analyzeWithGemini(new Uint8Array(buffer), mimeType, context, apiKey);
      draft = sanitizeGeminiDraft(raw, context, fallback);
      aiMode = "gemini";
      notice = `Analyzed with Gemini (${GEMINI_MODEL}). Review the draft before publishing.`;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      if (/HTTP (?:429|500|503)\b/i.test(reason) || /RESOURCE_EXHAUSTED|rate_limit|quota/i.test(reason)) {
        console.warn("[media] Gemini analysis failed; using local fallback draft.");
      }
      const shortReason = reason.length > 200 ? `${reason.slice(0, 197)}...` : reason;
      const authHint = /HTTP (?:401|403)\b/i.test(reason)
        ? " GEMINI_API_KEY appears to be invalid or unauthorized."
        : "";
      notice = `Gemini analysis failed (${shortReason}).${authHint} Showing a structured fallback draft — check GEMINI_API_KEY and try again for live video/audio analysis.`;
      aiMode = "fallback";
      draft = fallback;
    }
  }

  if (aiMode === "fallback") {
    try {
      const classification = await classifyAndCuratePost({
        title: draft.title,
        summary: draft.summary,
        content: draft.content_markdown,
        apply: false,
      });
      if (classification.space?.id && getRoom(classification.space.id)) {
        draft = { ...draft, room_id: classification.space.id };
      }
      if (classification.category?.slug || classification.category?.name) {
        draft = {
          ...draft,
          category: classification.category.slug || classification.category.name,
        };
      }
    } catch {
      // Keep the plain structured fallback draft when local classification is unavailable.
    }
  }

  const related = await findRelatedPages({
    title: draft.title,
    summary: draft.summary,
    content: draft.content_markdown,
  });
  await flushPgWrites();

  return NextResponse.json(
    {
      ok: true,
      mode,
      mediaUrl,
      videoUrl,
      audioUrl,
      aiMode,
      notice,
      draft,
      relatedMatches: related.matches,
      suggestedAction: related.suggestedAction,
      relatedSource: related.source,
    },
    { status: 200, headers: NO_STORE },
  );
}
