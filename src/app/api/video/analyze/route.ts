import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { NextRequest, NextResponse } from "next/server";

import { errorJson, getRequestAuth, NO_STORE } from "@/lib/api-helpers";
import { getRoom, getUploadsDir, listRooms, type WikiHighlight } from "@/lib/db";
import { isHubRole } from "@/lib/rbac";
import type { HubRole } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
const GEMINI_INLINE_LIMIT_BYTES = 18 * 1024 * 1024;

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "mkv", "ogv", "m4v"]);

const FALLBACK_NOTICE =
  "AI analysis is running in fallback mode because GEMINI_API_KEY is not configured. A structured draft was generated from video metadata — review and edit it before publishing.";

interface Sensors {
  lat?: number;
  lng?: number;
  altitude?: number;
  heading?: number;
}

interface GpsPoint {
  lat: number;
  lng: number;
}

interface VideoAnalysisDraft {
  title: string;
  summary: string;
  category: string;
  room_id: string | null;
  location_mode: "indoor" | "outdoor";
  markdown_body: string;
  rules: string[];
  required_role: HubRole;
  highlights: WikiHighlight[];
}

interface ExecResult {
  stdout: string;
  stderr: string;
}

function execFileUtf8(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { encoding: "utf8", timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(error);
          return;
        }
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      },
    );
  });
}

function parseIso6709(value: string): GpsPoint | null {
  const trimmed = value.trim();
  const match = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(trimmed);
  if (match) {
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }
  const named = /lat(?:itude)?\s*[:=]\s*(-?\d+(?:\.\d+)?).*?(?:lon|lng|longitude)\s*[:=]\s*(-?\d+(?:\.\d+)?)/i.exec(
    trimmed,
  );
  if (named) {
    const lat = Number(named[1]);
    const lng = Number(named[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }
  return null;
}

async function probeVideo(
  filePath: string,
): Promise<{ durationSec: number | null; gps: GpsPoint | null }> {
  try {
    const { stdout } = await execFileUtf8(
      "ffprobe",
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        filePath,
      ],
      20_000,
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string | number; tags?: Record<string, unknown> };
      streams?: Array<{ tags?: Record<string, unknown> }>;
    };
    const rawDuration = parsed.format?.duration;
    const duration = rawDuration !== undefined ? Number(rawDuration) : NaN;
    const durationSec = Number.isFinite(duration) && duration > 0 ? duration : null;

    let gps: GpsPoint | null = null;
    const tagSources: Array<Record<string, unknown>> = [];
    if (parsed.format?.tags) tagSources.push(parsed.format.tags);
    for (const stream of parsed.streams ?? []) {
      if (stream.tags) tagSources.push(stream.tags);
    }
    for (const tags of tagSources) {
      for (const [key, value] of Object.entries(tags)) {
        if (typeof value !== "string") continue;
        const lower = key.toLowerCase();
        if (
          lower.includes("location") ||
          lower.includes("gps") ||
          lower === "com.apple.quicktime.location.iso6709"
        ) {
          const parsedGps = parseIso6709(value);
          if (parsedGps) {
            gps = parsedGps;
            break;
          }
        }
      }
      if (gps) break;
    }

    return { durationSec, gps };
  } catch {
    return { durationSec: null, gps: null };
  }
}

async function extractThumbnail(
  videoPath: string,
  startSec: number,
  outputName: string,
): Promise<string | null> {
  const uploadsDir = getUploadsDir();
  const outputPath = path.join(uploadsDir, outputName);
  try {
    await execFileUtf8(
      "ffmpeg",
      [
        "-y",
        "-ss",
        String(Math.max(0, startSec)),
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-q:v",
        "3",
        outputPath,
      ],
      30_000,
    );
    await fs.access(outputPath);
    return `/api/uploads/${outputName}`;
  } catch {
    return null;
  }
}

function parseSensors(form: FormData): Sensors {
  const raw = form.get("sensors");
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const sensors: Sensors = {};
    for (const key of ["lat", "lng", "altitude", "heading"] as const) {
      const value = parsed[key];
      if (typeof value === "number" && Number.isFinite(value)) sensors[key] = value;
    }
    return sensors;
  } catch {
    return {};
  }
}

function humanizeFilename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, "");
  const words = base
    .replace(/[-_]+/g, " ")
    .replace(/[^a-zA-Z0-9 ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "Walk-and-Talk Draft";
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ")
    .slice(0, 120);
}

function fallbackHighlights(durationSec: number | null): WikiHighlight[] {
  if (!durationSec || durationSec < 1) {
    return [
      {
        start_sec: 0,
        end_sec: 10,
        label: "Video overview",
        note: "Review the recording and add precise timestamps.",
      },
    ];
  }
  const count = durationSec > 25 ? 3 : durationSec > 8 ? 2 : 1;
  const labels = ["Intro & overview", "Key details", "Wrap-up & tips"];
  const highlights: WikiHighlight[] = [];
  const segment = durationSec / count;
  for (let i = 0; i < count; i += 1) {
    const start = Math.floor(i * segment);
    const end = Math.floor((i + 1) * segment);
    highlights.push({
      start_sec: start,
      end_sec: Math.max(start + 1, end),
      label: labels[i] ?? `Segment ${i + 1}`,
      note: "Auto-generated segment from fallback analysis — refine after review.",
    });
  }
  return highlights;
}

function buildFallbackDraft(params: {
  filename: string;
  durationSec: number | null;
  sensors: Sensors;
  gps: GpsPoint | null;
}): VideoAnalysisDraft {
  const title = humanizeFilename(params.filename);
  const isOutdoor = Boolean(params.sensors.lat !== undefined || params.gps);
  const durationLabel = params.durationSec
    ? `${Math.round(params.durationSec)} seconds`
    : "unknown length";
  const locationNote = params.gps
    ? `GPS tag: ${params.gps.lat.toFixed(4)}, ${params.gps.lng.toFixed(4)}`
    : params.sensors.lat !== undefined && params.sensors.lng !== undefined
      ? `Sensor fix: ${params.sensors.lat.toFixed(4)}, ${params.sensors.lng.toFixed(4)}`
      : "No GPS metadata captured.";

  return {
    title,
    summary: `Draft wiki page generated from the video "${params.filename}" (${durationLabel}). ${locationNote} Review, refine, and add details before publishing.`,
    category: "general",
    room_id: null,
    location_mode: isOutdoor ? "outdoor" : "indoor",
    markdown_body: `# ${title}

> Draft captured with the Walk-and-Talk video-to-wiki pipeline. Review and replace this placeholder content with the details you record in the video.

## Overview

${durationLabel} recording captured from **${params.filename}**. ${locationNote}

## What you'll find here

- Add key equipment, layout details, or activities demonstrated in the video.
- Link related wiki pages and rooms on the spatial map.

## Rules & etiquette

- Add any space-specific rules or safety notes mentioned in the recording.

## Steward notes

Contact details and follow-up notes go here.`,
    rules: [
      "Respect the shared space and other members.",
      "Ask a steward before using specialized equipment.",
    ],
    required_role: "member",
    highlights: fallbackHighlights(params.durationSec),
  };
}

function clampHighlight(
  raw: Record<string, unknown>,
  durationSec: number | null,
): WikiHighlight | null {
  const startRaw = Number(raw.start_sec ?? raw.startSec ?? 0);
  const endRaw = Number(raw.end_sec ?? raw.endSec ?? startRaw);
  let start = Number.isFinite(startRaw) ? Math.max(0, startRaw) : 0;
  let end = Number.isFinite(endRaw) ? Math.max(start, endRaw) : start;
  if (durationSec) {
    start = Math.min(start, durationSec);
    end = Math.min(Math.max(end, start), durationSec);
  }
  const label =
    typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : "Highlight";
  const note = typeof raw.note === "string" ? raw.note : undefined;
  const box = Array.isArray(raw.box_2d)
    ? raw.box_2d.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    : null;
  return {
    start_sec: start,
    end_sec: end,
    label,
    ...(note ? { note } : {}),
    ...(box && box.length > 0 ? { box_2d: box } : {}),
  };
}

function normalizeAiDraft(
  raw: Record<string, unknown>,
  durationSec: number | null,
): VideoAnalysisDraft {
  const title =
    typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : "Walk-and-Talk Draft";
  const summary = typeof raw.summary === "string" ? raw.summary.trim() : "";
  const category =
    typeof raw.category === "string" && raw.category.trim() ? raw.category.trim() : "general";
  const roomIdRaw = typeof raw.room_id === "string" ? raw.room_id.trim() : "";
  const roomId = roomIdRaw && getRoom(roomIdRaw) ? roomIdRaw : null;
  const locationMode = raw.location_mode === "outdoor" ? "outdoor" : "indoor";
  const markdownBody =
    typeof raw.markdown_body === "string" && raw.markdown_body.trim() ? raw.markdown_body : "";

  const rules = Array.isArray(raw.rules)
    ? raw.rules
        .map((rule) => (typeof rule === "string" ? rule.trim() : ""))
        .filter((rule) => rule.length > 0)
    : [];

  const requiredRole: HubRole = isHubRole(raw.required_role) ? raw.required_role : "member";

  const highlights: WikiHighlight[] = [];
  if (Array.isArray(raw.highlights)) {
    for (const item of raw.highlights) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      const highlight = clampHighlight(item as Record<string, unknown>, durationSec);
      if (highlight) highlights.push(highlight);
    }
  }
  if (highlights.length === 0) highlights.push(...fallbackHighlights(durationSec));

  return {
    title,
    summary,
    category,
    room_id: roomId,
    location_mode: locationMode,
    markdown_body: markdownBody,
    rules,
    required_role: requiredRole,
    highlights,
  };
}

function buildAnalysisPrompt(params: {
  filename: string;
  durationSec: number | null;
  sensors: Sensors;
  gps: GpsPoint | null;
  rooms: Array<{ id: string; name: string; description: string }>;
}): string {
  const roomList = params.rooms
    .map((room) => `- ${room.id}: ${room.name} (${room.description})`)
    .join("\n");
  return `You are analyzing a Walk-and-Talk video for the OpenBelfry Hub Wiki, a community wiki with a 3D spatial map.
Watch the video and produce a wiki page draft as STRICT JSON only (no markdown fences, no commentary).

Context:
- Source filename: ${params.filename}
- Duration: ${params.durationSec ? `${params.durationSec.toFixed(1)} seconds` : "unknown"}
- Device sensors: ${JSON.stringify(params.sensors)}
- GPS metadata: ${JSON.stringify(params.gps)}
- Available hub rooms:
${roomList || "- (none)"}

Return a JSON object with EXACTLY these keys:
{
  "title": string (concise page title),
  "summary": string (1-2 sentence summary),
  "category": one of "equipment" | "space" | "rule" | "activity-outside" | "general",
  "room_id": string (one of the available room ids above, or null when unclear),
  "location_mode": "indoor" | "outdoor",
  "markdown_body": string (rich Markdown page body with headings, practical steps, and rules mentioned in the video),
  "rules": string[] (short actionable rules/etiquette),
  "required_role": one of "viewer" | "member" | "host" | "admin",
  "highlights": [
    {
      "start_sec": number,
      "end_sec": number,
      "label": string (short heading),
      "note": string (what is shown / why it matters),
      "box_2d": [ymin, xmin, ymax, xmax] normalized to 0-1000 or null
    }
  ]
}
Include 2-6 highlights covering the most useful moments. Use ONLY timestamps within the video duration. All text should be in English and grounded in what is visible or said in the video.`;
}

async function analyzeVideoWithGemini(params: {
  videoPath: string;
  mimeType: string;
  fileSize: number;
  prompt: string;
}): Promise<Record<string, unknown> | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  try {
    const parts: Array<Record<string, unknown>> = [{ text: params.prompt }];
    if (params.fileSize <= GEMINI_INLINE_LIMIT_BYTES) {
      const buffer = await fs.readFile(params.videoPath);
      parts.push({
        inline_data: {
          mime_type: params.mimeType,
          data: buffer.toString("base64"),
        },
      });
    } else {
      parts.push({
        text: "(The video file exceeds the inline upload limit; analyze using the metadata above and keep highlights approximate.)",
      });
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(90_000),
      },
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? "")
      .join("")
      .trim();
    if (!text) return null;
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
    const jsonText = (fenced ? fenced[1] : text).trim();
    const parsed: unknown = JSON.parse(jsonText);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * POST /api/video/analyze — multipart form with `video` file and optional
 * `sensors` JSON ({ lat, lng, altitude, heading }). Saves the video, probes it
 * with ffprobe, analyzes with Gemini when configured (fallback draft otherwise),
 * and extracts keyframe thumbnails with ffmpeg for each highlight.
 */
export async function POST(request: NextRequest) {
  const auth = getRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(
      403,
      "forbidden",
      "Only members, hosts, and admins can analyze Walk-and-Talk videos.",
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorJson(400, "invalid_form", "Expected multipart/form-data.");
  }

  const file = form.get("video") ?? form.get("file");
  if (!(file instanceof File)) {
    return errorJson(400, "missing_video", 'No video was provided in the "video" field.');
  }
  if (file.size === 0) {
    return errorJson(400, "empty_video", "The uploaded video is empty.");
  }
  if (file.size > MAX_VIDEO_BYTES) {
    return errorJson(413, "file_too_large", "Video exceeds the 250 MB upload limit.");
  }

  const nameExt = file.name.includes(".")
    ? file.name.split(".").pop()!.toLowerCase()
    : "";
  const ext = VIDEO_EXTENSIONS.has(nameExt)
    ? nameExt
    : file.type === "video/webm"
      ? "webm"
      : file.type === "video/quicktime"
        ? "mov"
        : "mp4";
  const mimeType =
    file.type || (ext === "webm" ? "video/webm" : ext === "mov" ? "video/quicktime" : "video/mp4");

  const uploadsDir = getUploadsDir();
  const videoFilename = `video-${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
  const videoPath = path.join(uploadsDir, videoFilename);

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(videoPath, buffer);
  } catch (error) {
    return errorJson(
      500,
      "save_failed",
      error instanceof Error ? error.message : "Could not save the uploaded video.",
    );
  }

  const sensors = parseSensors(form);
  const probe = await probeVideo(videoPath);
  const gps = probe.gps ?? (sensors.lat !== undefined && sensors.lng !== undefined
    ? { lat: sensors.lat, lng: sensors.lng }
    : null);

  let aiMode: "gemini" | "fallback" = "fallback";
  let notice: string | null = FALLBACK_NOTICE;
  let draft: VideoAnalysisDraft | null = null;

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey) {
    const prompt = buildAnalysisPrompt({
      filename: file.name || videoFilename,
      durationSec: probe.durationSec,
      sensors,
      gps,
      rooms: listRooms().map((room) => ({
        id: room.id,
        name: room.name,
        description: room.description,
      })),
    });
    const aiRaw = await analyzeVideoWithGemini({
      videoPath,
      mimeType,
      fileSize: file.size,
      prompt,
    });
    if (aiRaw) {
      draft = normalizeAiDraft(aiRaw, probe.durationSec);
      aiMode = "gemini";
      notice = null;
    } else {
      notice =
        "AI analysis could not be completed (Gemini returned an error or invalid output). A structured fallback draft was generated — review and edit it before publishing.";
    }
  }

  if (!draft) {
    draft = buildFallbackDraft({
      filename: file.name || videoFilename,
      durationSec: probe.durationSec,
      sensors,
      gps,
    });
  }

  // Extract a JPEG keyframe thumbnail for each highlight.
  const baseName = videoFilename.replace(/\.[^.]+$/, "");
  const highlightsWithThumbs: WikiHighlight[] = [];
  for (let i = 0; i < draft.highlights.length; i += 1) {
    const highlight = draft.highlights[i];
    const thumbName = `thumb-${baseName}-${i}.jpg`;
    const thumbnailUrl = await extractThumbnail(videoPath, highlight.start_sec, thumbName);
    highlightsWithThumbs.push({
      ...highlight,
      ...(thumbnailUrl ? { thumbnail_url: thumbnailUrl } : {}),
    });
  }

  const videoUrl = `/api/uploads/${videoFilename}`;

  return NextResponse.json(
    {
      aiMode,
      notice,
      ...draft,
      highlights: highlightsWithThumbs,
      video_url: videoUrl,
      video_filename: videoFilename,
      duration_sec: probe.durationSec,
      sensors,
      gps,
    },
    { status: 200, headers: NO_STORE },
  );
}

