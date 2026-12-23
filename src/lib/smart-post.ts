import { execFile } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";

import { listWikiPages } from "./db";
import {
  fetchFallbackVoice,
  isRateLimitOrQuotaError,
} from "./fallback-fetch";
import { getMediaRoot, getPostJob, updatePostJob, type PostJob } from "./post-jobs";
import { findRelatedPages, significantTokens, type RelatedMatch } from "./related";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_GROQ_CHAT_MODEL = "openai/gpt-oss-20b";
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_STT_MODEL = "whisper-large-v3-turbo";
const TEXT_LLM_TIMEOUT_MS = 35_000;
const VISION_TIMEOUT_MS = 60_000;
const STT_TIMEOUT_MS = 30_000;
const RELATED_TIMEOUT_MS = 3_000;
const FFMPEG_TIMEOUT_MS = 60_000;
const MAX_RELATED_POSTS = 5;
const MIN_RELATED_POSTS = 3;
const DEFAULT_BOX_2D: [number, number, number, number] = [140, 120, 860, 880];

export interface RelatedPost {
  title: string;
  slug: string;
  url: string;
  snippet: string;
  score: number;
}

export interface AssistTextPostInput {
  content: string;
  title?: string;
  mediaNames?: string[];
  roomId?: string | null;
}

export interface AssistTextPostResult {
  title: string;
  summary: string;
  related_posts: RelatedPost[];
}

interface RawKeyframe {
  index: number;
  timeSec: number;
  rawPath: string;
}

interface AnalyzedFrame extends RawKeyframe {
  label: string;
  caption: string;
  box_2d: [number, number, number, number];
}

interface RenderedFrame extends AnalyzedFrame {
  imageUrl: string;
  annotatedPath: string;
}

interface VisionAnalysis {
  title: string | null;
  summary: string | null;
  overview: string | null;
  frames: AnalyzedFrame[];
  source: "gemini" | "fallback";
}

interface VoiceDraft {
  title: string;
  summary: string;
  markdown: string;
  source: "llm" | "fallback";
}

interface VideoNarrative {
  title: string;
  summary: string;
  overview: string;
}

// ---------------------------------------------------------------------------
// Small text helpers
// ---------------------------------------------------------------------------

function compactText(value: string, maxLength?: number): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (!maxLength || collapsed.length <= maxLength) return collapsed;
  const sliced = collapsed.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trim()}…`;
}

function truncateText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength)}\n\n[...truncated]`;
}

function stripMarkdownForSummary(value: string): string {
  return value
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}(?:>\s?)+/gm, "")
    .replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_`#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function deriveTitleFromContent(content: string): string {
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (heading?.[1]) {
      const cleaned = compactText(stripMarkdownForSummary(heading[1]), 80);
      if (cleaned) return cleaned;
    }
  }
  const plain = stripMarkdownForSummary(content);
  if (!plain) return "Untitled post";
  const firstSentence = splitSentences(plain)[0] ?? plain;
  return compactText(firstSentence, 72) || "Untitled post";
}

function deriveSummaryFromContent(content: string): string {
  const plain = stripMarkdownForSummary(content);
  if (!plain) return "";
  const sentences = splitSentences(plain);
  const joined = sentences.slice(0, 2).join(" ");
  return compactText(joined || plain, 240);
}

function asTrimmedText(value: unknown, maxLength?: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return maxLength ? compactText(trimmed, maxLength) : trimmed;
}

function escapeMarkdownAlt(value: string): string {
  return compactText(value, 120).replace(/[[\]]/g, "").replace(/\s+/g, " ") || "Screenshot";
}

function capitalizeFirstLetter(value: string): string {
  if (!value) return value;
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

/** Removes adjacent repeated words/phrases, e.g. "red control control red control box". */
function dedupeRepeatedText(value: string): string {
  const tokens = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  let changed = true;
  let guard = 0;
  while (changed && guard < 64) {
    changed = false;
    guard += 1;
    const maxLen = Math.floor(tokens.length / 2);
    for (let len = maxLen; len >= 1 && !changed; len -= 1) {
      for (let i = 0; i + len * 2 <= tokens.length; i += 1) {
        let same = true;
        for (let j = 0; j < len; j += 1) {
          if (tokens[i + j].toLowerCase() !== tokens[i + len + j].toLowerCase()) {
            same = false;
            break;
          }
        }
        if (same) {
          tokens.splice(i + len, len);
          changed = true;
          break;
        }
      }
    }
  }
  return tokens.join(" ");
}

function normalizeFrameLabel(raw: string, fallback: string): string {
  const cleaned = dedupeRepeatedText(raw)
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .trim();
  const base = cleaned || fallback;
  const capped = compactText(base, 80);
  return capitalizeFirstLetter(capped);
}

function normalizeFrameCaption(raw: string, maxLength?: number): string {
  const cleaned = dedupeRepeatedText(raw);
  const capped = maxLength ? compactText(cleaned, maxLength) : cleaned;
  return capitalizeFirstLetter(capped);
}

/**
 * Strips a leading duplicate of the frame label from a caption so a combined
 * "Label — caption" line never repeats the object name.
 */
function captionWithoutLeadingLabel(caption: string, label: string): string {
  const cleanLabel = dedupeRepeatedText(label)
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/[.:;,]+$/g, "")
    .trim();
  if (!cleanLabel) return caption;
  const lowerCaption = caption.toLowerCase();
  const lowerLabel = cleanLabel.toLowerCase();
  const prefixes = [
    `the ${lowerLabel}`,
    `a ${lowerLabel}`,
    `an ${lowerLabel}`,
    lowerLabel,
  ];
  for (const prefix of prefixes) {
    if (!lowerCaption.startsWith(prefix)) continue;
    const nextChar = caption.charAt(prefix.length);
    if (nextChar && !/[\s,;:.—-]/.test(nextChar)) continue;
    const remainder = caption
      .slice(prefix.length)
      .replace(/^[\s,;:.—-]+/, "")
      .trim();
    return dedupeRepeatedText(remainder);
  }
  return caption;
}

function formatTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalSeconds = Math.floor(safe);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

// ---------------------------------------------------------------------------
// JSON parsing helpers for model responses
// ---------------------------------------------------------------------------

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]?.trim()) return fenced[1].trim();
  return trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}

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

function parseJsonObject(text: string): Record<string, unknown> {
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
      // Try next extraction.
    }
  }
  throw new Error("Model returned invalid JSON.");
}

function geminiResponseText(payload: unknown): string {
  const candidate = (payload as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  })?.candidates?.[0];
  return (candidate?.content?.parts ?? [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");
}

function getTextGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

function getGroqChatModel(): string {
  return process.env.GROQ_CHAT_MODEL?.trim() || DEFAULT_GROQ_CHAT_MODEL;
}

async function callGroqJson(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string,
): Promise<Record<string, unknown>> {
  const response = await fetch(GROQ_CHAT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: getGroqChatModel(),
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(TEXT_LLM_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    if (isRateLimitOrQuotaError(response.status, body)) {
      console.warn(
        `[smart-post] Groq completion rate-limited (HTTP ${response.status}); falling back.`,
      );
    }
    throw new Error(`Groq completion failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const rawText = payload.choices?.[0]?.message?.content;
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("Groq completion returned no content.");
  }
  return parseJsonObject(rawText);
}

async function callGeminiTextJson(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string,
): Promise<Record<string, unknown>> {
  const response = await fetch(
    `${GEMINI_API_BASE}/v1beta/models/${getTextGeminiModel()}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { role: "user", parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.2,
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(TEXT_LLM_TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    if (isRateLimitOrQuotaError(response.status, body)) {
      console.warn(
        `[smart-post] Gemini completion rate-limited (HTTP ${response.status}); falling back to local draft.`,
      );
    }
    throw new Error(`Gemini completion failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as unknown;
  const rawText = geminiResponseText(payload);
  if (!rawText.trim()) {
    throw new Error("Gemini completion returned no content.");
  }
  return parseJsonObject(rawText);
}

/** Calls Gemini (primary), then Groq (secondary), else returns null. */
async function askTextLlmJson(
  systemPrompt: string,
  userPrompt: string,
): Promise<Record<string, unknown> | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    try {
      return await callGeminiTextJson(systemPrompt, userPrompt, geminiKey);
    } catch {
      // Rate-limited or failed: fall through to Groq.
    }
  }
  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    try {
      return await callGroqJson(systemPrompt, userPrompt, groqKey);
    } catch {
      // Fall through to deterministic fallback.
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Related posts (Qdrant via related.ts with SQLite fallback + padding)
// ---------------------------------------------------------------------------

function toRelatedPost(
  slug: string,
  title: string,
  snippetSource: string,
  score: number,
): RelatedPost {
  return {
    title: title.trim() || slug,
    slug,
    url: `/wiki/${slug}`,
    snippet: compactText(snippetSource, 180),
    score: Math.max(0, Math.min(1, Math.round(score * 1000) / 1000)),
  };
}

async function findRelatedPosts(input: {
  title?: string;
  summary?: string;
  content?: string;
  excludeSlug?: string;
}): Promise<RelatedPost[]> {
  const query = [input.title, input.summary, input.content]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join("\n\n");
  if (!query) return [];

  let matches: RelatedMatch[] = [];
  try {
    const related = await withTimeout(
      findRelatedPages({
        title: input.title,
        summary: input.summary,
        content: input.content?.slice(0, 4000),
        excludeSlug: input.excludeSlug,
      }),
      RELATED_TIMEOUT_MS,
      "related_lookup_timeout",
    );
    matches = related.matches;
  } catch {
    matches = [];
  }

  const out: RelatedPost[] = [];
  const seen = new Set<string>();
  const excludeSlug = input.excludeSlug?.trim();
  if (excludeSlug) seen.add(excludeSlug);

  const push = (post: RelatedPost): void => {
    if (!post.slug || seen.has(post.slug) || out.length >= MAX_RELATED_POSTS) return;
    seen.add(post.slug);
    out.push(post);
  };

  for (const match of matches) {
    push(toRelatedPost(match.slug, match.title, match.summary || match.matchReason, match.score));
  }

  if (out.length < MIN_RELATED_POSTS) {
    const queryTokens = new Set(
      significantTokens(
        `${input.title ?? ""} ${input.summary ?? ""} ${(input.content ?? "").slice(0, 1500)}`,
      ),
    );
    const fallbackPages = listWikiPages({ status: "published", topLevel: true })
      .filter((page) => !seen.has(page.slug))
      .map((page) => {
        const pageTokens = new Set(
          significantTokens(`${page.title} ${page.summary} ${page.category}`),
        );
        let overlap = 0;
        for (const token of queryTokens) {
          if (pageTokens.has(token)) overlap += 1;
        }
        return { page, overlap };
      })
      .sort(
        (a, b) =>
          b.overlap - a.overlap || a.page.title.localeCompare(b.page.title),
      );

    for (const { page, overlap } of fallbackPages) {
      if (out.length >= MIN_RELATED_POSTS) break;
      const score = overlap > 0 ? Math.min(0.25, 0.05 + overlap * 0.02) : 0.02;
      push(
        toRelatedPost(
          page.slug,
          page.title,
          page.summary || stripMarkdownForSummary(page.markdownBody),
          score,
        ),
      );
    }
  }

  return out.slice(0, MAX_RELATED_POSTS);
}

function relatedSection(related: RelatedPost[]): string {
  if (related.length === 0) return "";
  const lines = related.map((post) => {
    const title = post.title.replace(/\s+/g, " ").trim() || post.slug;
    const url = post.url?.trim() || `/wiki/${post.slug}`;
    const snippet = post.snippet.replace(/\s+/g, " ").trim();
    return `- [${title}](${url})${snippet ? ` — ${snippet}` : ""}`;
  });
  return `## Related Posts\n\n${lines.join("\n")}`;
}

function appendRelatedSection(markdown: string, related: RelatedPost[]): string {
  const trimmed = markdown.trim();
  if (related.length === 0) return trimmed;
  if (/^##\s+Related Posts\s*$/im.test(trimmed)) return trimmed;
  return `${trimmed}\n\n${relatedSection(related)}`;
}

// ---------------------------------------------------------------------------
// Text post assist
// ---------------------------------------------------------------------------

const ASSIST_SYSTEM_PROMPT = `You are an editorial assistant for the Valley of the Commons community wiki at Commons Hub, Austria.
Given a draft post, write a concise, accurate title and a 1-2 sentence summary.
Stay grounded in the draft content; do not invent details.
Return only a JSON object with this exact shape: {"title": string, "summary": string}`;

export async function assistTextPost(input: AssistTextPostInput): Promise<AssistTextPostResult> {
  const content = typeof input.content === "string" ? input.content.trim() : "";
  const providedTitle = typeof input.title === "string" ? input.title.trim() : "";
  const mediaNames = Array.isArray(input.mediaNames)
    ? input.mediaNames.filter((name) => typeof name === "string" && name.trim())
    : [];
  const roomId = typeof input.roomId === "string" ? input.roomId.trim() : "";

  const fallbackTitle = providedTitle || deriveTitleFromContent(content);
  const fallbackSummary = deriveSummaryFromContent(content);

  let title = fallbackTitle;
  let summary = fallbackSummary;

  if (content) {
    const userPrompt = [
      `Draft title (may be empty): ${providedTitle || "(none)"}`,
      `Room: ${roomId || "(none)"}`,
      `Media attachments: ${mediaNames.length > 0 ? mediaNames.join(", ") : "(none)"}`,
      "",
      "Draft content:",
      '"""',
      truncateText(content, 6000),
      '"""',
    ].join("\n");

    const parsed = await askTextLlmJson(ASSIST_SYSTEM_PROMPT, userPrompt);
    if (parsed) {
      const modelTitle = asTrimmedText(parsed.title, 120);
      const modelSummary = asTrimmedText(parsed.summary ?? parsed.description, 400);
      if (modelTitle) title = modelTitle;
      if (modelSummary) summary = modelSummary;
    }
  }

  if (!title) title = providedTitle || "Untitled post";
  if (!summary) summary = deriveSummaryFromContent(content);

  const relatedPosts = await findRelatedPosts({
    title,
    summary,
    content,
  });

  return {
    title,
    summary,
    related_posts: relatedPosts,
  };
}

// ---------------------------------------------------------------------------
// Speech-to-text helpers
// ---------------------------------------------------------------------------

async function transcribeWithVoiceEngine(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
): Promise<string> {
  const form = new FormData();
  form.append(
    "audio",
    new Blob([new Uint8Array(buffer)], { type: mimeType || "audio/webm" }),
    fileName,
  );
  const response = await fetchFallbackVoice("/stt", {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(STT_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`voice-engine STT failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { text?: unknown };
  if (typeof payload.text !== "string") {
    throw new Error("voice-engine STT returned an invalid response.");
  }
  return payload.text.trim();
}

async function transcribeWithGroq(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  apiKey: string,
): Promise<string> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(buffer)], { type: mimeType || "audio/webm" }),
    fileName,
  );
  form.append("model", GROQ_STT_MODEL);
  form.append("language", "en");
  form.append("response_format", "json");
  const response = await fetch(GROQ_STT_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    cache: "no-store",
    signal: AbortSignal.timeout(STT_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    if (isRateLimitOrQuotaError(response.status, body)) {
      console.warn(
        `[smart-post] Groq transcription rate-limited (HTTP ${response.status}); falling back.`,
      );
    }
    throw new Error(`Groq transcription failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { text?: unknown };
  if (typeof payload.text !== "string") {
    throw new Error("Groq transcription returned an invalid response.");
  }
  return payload.text.trim();
}

async function transcribeAudioBuffer(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
): Promise<string> {
  const errors: string[] = [];
  try {
    return await transcribeWithVoiceEngine(buffer, fileName, mimeType);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "voice-engine STT failed");
  }
  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    try {
      return await transcribeWithGroq(buffer, fileName, mimeType, groqKey);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "Groq transcription failed");
    }
  } else {
    errors.push("GROQ_API_KEY is not configured");
  }
  throw new Error(errors.join("; ") || "Transcription unavailable");
}

// ---------------------------------------------------------------------------
// Voice post job
// ---------------------------------------------------------------------------

const VOICE_DRAFT_SYSTEM_PROMPT = `You are an editorial assistant for the Valley of the Commons community wiki at Commons Hub, Austria.
Turn the supplied voice transcript into a clear, accurate, well-structured wiki post in plain Markdown.
Preserve concrete facts, names, numbers, and steps from the transcript. Do not invent details that are not in the transcript.
Use ## main sections and ### subsections where useful. Do not include a top-level # title heading.
Return only a JSON object with this exact shape: {"title": string, "summary": string, "markdown": string}`;

function fallbackVoiceDraft(transcript: string): VoiceDraft {
  const cleaned = transcript.trim();
  if (!cleaned) {
    return {
      title: "Voice Note",
      summary: "A short voice note recorded in the hub.",
      markdown: [
        "## Voice Note",
        "",
        "A voice note was uploaded, but no speech could be transcribed from the recording. Listen to the original audio for details, then expand this draft.",
      ].join("\n"),
      source: "fallback",
    };
  }

  const plain = stripMarkdownForSummary(cleaned);
  const sentences = splitSentences(plain);
  const title = compactText(sentences[0] ?? plain, 72) || "Voice Note";
  const summary = compactText(sentences.slice(0, 2).join(" ") || plain, 240);
  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");

  const markdown = [
    "## Overview",
    "",
    summary,
    "",
    "## Transcript",
    "",
    paragraphs || cleaned,
  ].join("\n");

  return { title, summary, markdown, source: "fallback" };
}

async function generateVoiceDraft(transcript: string): Promise<VoiceDraft> {
  const fallback = fallbackVoiceDraft(transcript);
  if (!transcript.trim()) return fallback;

  const userPrompt = [
    "Voice transcript:",
    '"""',
    truncateText(transcript, 12000),
    '"""',
    "",
    "Write the wiki post as JSON with title, summary, and markdown.",
  ].join("\n");

  const parsed = await askTextLlmJson(VOICE_DRAFT_SYSTEM_PROMPT, userPrompt);
  if (!parsed) return fallback;

  const title = asTrimmedText(parsed.title, 120) ?? fallback.title;
  const summary =
    asTrimmedText(parsed.summary ?? parsed.description, 400) ?? fallback.summary;
  const markdown =
    asTrimmedText(
      parsed.markdown ?? parsed.content_markdown ?? parsed.contentMarkdown ?? parsed.content,
    ) ?? fallback.markdown;

  return { title, summary, markdown, source: "llm" };
}

function failPostJob(jobId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const clean = compactText(message || "Post processing failed.", 500);
  updatePostJob(jobId, {
    status: "failed",
    stage: "failed",
    errorMessage: clean,
  });
}

async function runVoicePostJob(jobId: string): Promise<void> {
  const job = getPostJob(jobId);
  if (!job) return;

  try {
    updatePostJob(jobId, { status: "processing", stage: "transcribing", errorMessage: null });

    // Stage 1 (15%): transcribe the uploaded audio.
    const buffer = await fsp.readFile(job.inputMediaPath);
    const ext = path.extname(job.inputMediaPath).toLowerCase();
    const mimeType =
      ext === ".wav"
        ? "audio/wav"
        : ext === ".mp3"
          ? "audio/mpeg"
          : ext === ".m4a"
            ? "audio/mp4"
            : ext === ".ogg" || ext === ".oga"
              ? "audio/ogg"
              : ext === ".mp4"
                ? "audio/mp4"
                : "audio/webm";
    let transcript: string;
    try {
      transcript = await transcribeAudioBuffer(buffer, path.basename(job.inputMediaPath), mimeType);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      throw new Error(`Could not transcribe the voice recording: ${reason}`);
    }
    updatePostJob(jobId, { stage: "summarizing", progress: 15 });

    // Stage 2 (55%): turn the transcript into a structured wiki draft.
    const draft = await generateVoiceDraft(transcript);
    updatePostJob(jobId, { stage: "finding_related", progress: 55 });

    // Stage 3 (85%): find related wiki posts.
    const relatedPosts = await findRelatedPosts({
      title: draft.title,
      summary: draft.summary,
      content: transcript || draft.markdown,
    });
    updatePostJob(jobId, { stage: "finalizing", progress: 85 });

    // Stage 4 (100%): persist the finished post draft.
    const markdown = appendRelatedSection(draft.markdown, relatedPosts);
    const result = {
      title: draft.title,
      summary: draft.summary,
      markdown,
      content_markdown: markdown,
      transcript,
      audio_url: job.inputMediaUrl,
      audioUrl: job.inputMediaUrl,
      related_posts: relatedPosts,
      relatedPosts,
    };

    updatePostJob(jobId, {
      status: "ready",
      stage: "ready",
      progress: 100,
      resultJson: JSON.stringify(result),
      errorMessage: null,
    });
  } catch (error) {
    failPostJob(jobId, error);
  }
}

/** Starts the detached voice post pipeline. Never tied to an HTTP request. */
export function enqueueVoicePostJob(jobId: string): void {
  void Promise.resolve()
    .then(() => runVoicePostJob(jobId))
    .catch((error) => failPostJob(jobId, error));
}

// ---------------------------------------------------------------------------
// FFmpeg / ffprobe / Pillow helpers
// ---------------------------------------------------------------------------

function execFileText(
  command: string,
  args: string[],
  timeoutMs: number = FFMPEG_TIMEOUT_MS,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr ?? "").trim() || error.message;
          reject(new Error(`${command} failed: ${detail.slice(0, 300)}`));
          return;
        }
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      },
    );
  });
}

async function extractAudioTrack(inputPath: string, outputPath: string): Promise<boolean> {
  try {
    await execFileText("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-i",
      inputPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "pcm_s16le",
      outputPath,
    ]);
  } catch {
    return false;
  }
  try {
    const info = await fsp.stat(outputPath);
    return info.isFile() && info.size > 44;
  } catch {
    return false;
  }
}

async function probeDuration(inputPath: string): Promise<number> {
  try {
    const { stdout } = await execFileText("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      inputPath,
    ]);
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (const line of lines) {
      const value = Number(line);
      if (Number.isFinite(value) && value > 0) return value;
    }
    return 0;
  } catch {
    return 0;
  }
}

function keyframeCount(duration: number): number {
  if (duration <= 0) return 1;
  if (duration < 6) return 4;
  if (duration < 16) return 5;
  return 6;
}

async function extractKeyframes(
  inputPath: string,
  jobDir: string,
  duration: number,
): Promise<RawKeyframe[]> {
  await fsp.mkdir(jobDir, { recursive: true });
  const count = keyframeCount(duration);
  const frames: RawKeyframe[] = [];
  const safeDuration = Math.max(duration, 0);

  for (let i = 0; i < count; i += 1) {
    const rawTime =
      safeDuration > 0 ? (safeDuration * (i + 0.5)) / count : 0;
    const timeSec = Math.max(
      0,
      Math.min(rawTime, safeDuration > 0 ? Math.max(0, safeDuration - 0.1) : 0),
    );
    const rawPath = path.join(jobDir, `frame-${i + 1}.png`);
    try {
      await execFileText("ffmpeg", [
        "-y",
        "-v",
        "error",
        "-ss",
        timeSec.toFixed(3),
        "-i",
        inputPath,
        "-frames:v",
        "1",
        "-vf",
        "scale='min(1280,iw)':-2",
        rawPath,
      ]);
      const info = await fsp.stat(rawPath);
      if (info.isFile() && info.size > 0) {
        frames.push({ index: i + 1, timeSec, rawPath });
      }
    } catch {
      // Skip frames that ffmpeg cannot extract and keep the rest.
    }
  }
  return frames;
}

const ANNOTATE_SCRIPT = `
import sys
from PIL import Image, ImageDraw, ImageFont

src, dst = sys.argv[1], sys.argv[2]
coords = [float(v) for v in sys.argv[3:7]]
ymin, xmin, ymax, xmax = coords
label = sys.argv[7] if len(sys.argv) > 7 else "Frame"

img = Image.open(src).convert("RGB")
w, h = img.size
if w <= 0 or h <= 0:
    raise SystemExit("empty image")

def clamp(v, lo, hi):
    return max(lo, min(hi, v))

x0 = int(round(clamp(xmin, 0, 1000) / 1000.0 * w))
y0 = int(round(clamp(ymin, 0, 1000) / 1000.0 * h))
x1 = int(round(clamp(xmax, 0, 1000) / 1000.0 * w))
y1 = int(round(clamp(ymax, 0, 1000) / 1000.0 * h))
if x1 <= x0:
    x1 = min(w - 1, x0 + 4)
if y1 <= y0:
    y1 = min(h - 1, y0 + 4)

draw = ImageDraw.Draw(img)
thickness = max(5, min(18, int(round(min(w, h) * 0.012))))
outer = thickness + max(4, thickness // 2)
draw.rectangle([x0, y0, x1, y1], outline=(15, 23, 42), width=outer)
draw.rectangle([x0, y0, x1, y1], outline=(255, 212, 0), width=thickness)

font_size = max(16, min(44, int(round(w * 0.028))))
font = None
for font_path in [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu-sans-mono-fonts/DejaVuSansMono-Bold.ttf",
]:
    try:
        font = ImageFont.truetype(font_path, font_size)
        break
    except Exception:
        font = None
if font is None:
    try:
        font = ImageFont.load_default(size=font_size)
    except Exception:
        font = ImageFont.load_default()

text = " ".join(str(label).split())[:80] or "Frame"
bbox = draw.textbbox((0, 0), text, font=font)
tw = bbox[2] - bbox[0]
th = bbox[3] - bbox[1]
pad_x = max(10, int(round(font_size * 0.6)))
pad_y = max(6, int(round(font_size * 0.35)))
pill_w = tw + pad_x * 2
pill_h = th + pad_y * 2
px = int(clamp(x0, 8, max(8, w - pill_w - 8)))
if y0 - pill_h - 10 >= 8:
    py = y0 - pill_h - 10
elif y1 + 10 + pill_h <= h - 8:
    py = y1 + 10
else:
    py = y0 + 10
py = int(clamp(py, 8, max(8, h - pill_h - 8)))
draw.rounded_rectangle([px, py, px + pill_w, py + pill_h], radius=max(6, pill_h // 2), fill=(15, 23, 42))
draw.text((px + pad_x - bbox[0], py + pad_y - bbox[1]), text, font=font, fill=(255, 255, 255))
img.save(dst, "PNG")
`;

async function renderAnnotatedFrame(
  rawPath: string,
  outputPath: string,
  box: [number, number, number, number],
  label: string,
): Promise<void> {
  await fsp.mkdir(path.dirname(outputPath), { recursive: true });
  try {
    await execFileText(
      "python3",
      [
        "-c",
        ANNOTATE_SCRIPT,
        rawPath,
        outputPath,
        String(box[0]),
        String(box[1]),
        String(box[2]),
        String(box[3]),
        label,
      ],
      30_000,
    );
    const info = await fsp.stat(outputPath);
    if (info.isFile() && info.size > 0) return;
  } catch {
    // Fall through to the raw PNG copy.
  }
  await fsp.copyFile(rawPath, outputPath);
}

// ---------------------------------------------------------------------------
// Vision frame analysis
// ---------------------------------------------------------------------------

function normalizeBox2d(raw: unknown): [number, number, number, number] {
  let values: unknown[] | null = null;
  if (Array.isArray(raw)) {
    values = raw;
  } else if (raw !== null && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const ymin = obj.ymin ?? obj.y_min ?? obj.y1 ?? obj.top;
    const xmin = obj.xmin ?? obj.x_min ?? obj.x1 ?? obj.left;
    const ymax = obj.ymax ?? obj.y_max ?? obj.y2 ?? obj.bottom;
    const xmax = obj.xmax ?? obj.x_max ?? obj.x2 ?? obj.right;
    if (
      ymin !== undefined &&
      xmin !== undefined &&
      ymax !== undefined &&
      xmax !== undefined
    ) {
      values = [ymin, xmin, ymax, xmax];
    }
  }
  if (!values || values.length !== 4) return [...DEFAULT_BOX_2D];
  const nums = values.map((value) =>
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN,
  );
  if (nums.some((value) => !Number.isFinite(value))) return [...DEFAULT_BOX_2D];
  const [ymin, xmin, ymax, xmax] = nums.map((value) =>
    Math.max(0, Math.min(1000, Math.round(value))),
  );
  if (ymax <= ymin || xmax <= xmin) return [...DEFAULT_BOX_2D];
  return [ymin, xmin, ymax, xmax];
}

function fallbackFrame(frame: RawKeyframe): AnalyzedFrame {
  return {
    ...frame,
    label: `Scene ${frame.index}`,
    caption: `Key moment from the video at ${formatTimestamp(frame.timeSec)}.`,
    box_2d: [...DEFAULT_BOX_2D],
  };
}

function fallbackVisionAnalysis(frames: RawKeyframe[]): VisionAnalysis {
  return {
    title: null,
    summary: null,
    overview: null,
    frames: frames.slice(0, 6).map(fallbackFrame),
    source: "fallback",
  };
}

function visionGeminiModels(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  const models = [configured || DEFAULT_GEMINI_MODEL];
  // Multimodal fallback: gemini-3-flash-preview is available for vision when
  // the lightweight text model is overloaded (gemini-2.5-flash is retired).
  if (!models.includes("gemini-3-flash-preview")) models.push("gemini-3-flash-preview");
  return models;
}

function buildVisionPrompt(transcript: string, frameCount: number): string {
  const transcriptPart = transcript.trim()
    ? `Spoken transcript:\n"""\n${truncateText(transcript, 6000)}\n"""`
    : "The video has no usable spoken transcript (it may be silent).";
  return `You are analyzing ${frameCount} representative keyframes from a video recorded at Commons Hub in the alpine Valley of the Commons (Austria).
${transcriptPart}

The keyframes are attached in order. Select the 4 to 6 most informative frames (or all frames when fewer are attached).
For each selected frame, identify the primary object, equipment, person, or area being shown and draw a tight bounding box around it.

Return ONLY a JSON object (no markdown fences, no commentary) with this exact shape:
{
  "title": string,
  "summary": string,
  "overview": string,
  "frames": [
    {
      "index": number,
      "label": string,
      "caption": string,
      "box_2d": [ymin, xmin, ymax, xmax]
    }
  ]
}

Rules:
- index is the 1-based keyframe number (1..${frameCount}).
- label is a concise 2-6 word description of the main subject.
- caption is 1-2 plain sentences describing what is shown and why it matters.
- box_2d uses integers normalized to 0-1000 relative to the full frame with ymin < ymax and xmin < xmax. Draw it tightly around the main object, not the full frame.
- title is a concise post title (max 80 characters), summary is 1-2 sentences, overview is a short plain-text lead paragraph.`;
}

function sanitizeVisionAnalysis(
  parsed: Record<string, unknown>,
  rawFrames: RawKeyframe[],
): VisionAnalysis {
  const rawList = Array.isArray(parsed.frames)
    ? parsed.frames
    : Array.isArray(parsed.keyframes)
      ? parsed.keyframes
      : Array.isArray(parsed.highlights)
        ? parsed.highlights
        : [];

  const used = new Set<number>();
  const selected: AnalyzedFrame[] = [];
  const nextUnusedFrame = (preferred?: number): RawKeyframe | undefined => {
    if (preferred !== undefined) {
      const match =
        rawFrames.find((frame) => frame.index === preferred) ??
        (preferred >= 1 && preferred <= rawFrames.length
          ? rawFrames[preferred - 1]
          : undefined);
      if (match && !used.has(match.index)) return match;
    }
    return rawFrames.find((frame) => !used.has(frame.index));
  };

  for (let i = 0; i < rawList.length && selected.length < 6; i += 1) {
    const entry = rawList[i];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;

    const indexRaw = item.index ?? item.frame_index ?? item.frame ?? item.id;
    let preferred: number | undefined;
    if (typeof indexRaw === "number" && Number.isFinite(indexRaw)) {
      preferred = Math.round(indexRaw);
    } else if (typeof indexRaw === "string" && indexRaw.trim()) {
      const match = /(\d+)/.exec(indexRaw.trim());
      if (match) preferred = Number(match[1]);
    }
    // Never drop an LLM-described frame: if its index is missing, repeated, or
    // out of range, map the description to the next unused extracted frame.
    const target = nextUnusedFrame(preferred) ?? nextUnusedFrame(rawFrames[i]?.index);
    if (!target) continue;
    used.add(target.index);

    const rawLabel =
      asTrimmedText(item.label ?? item.title) ?? `Scene ${target.index}`;
    const label = normalizeFrameLabel(rawLabel, `Scene ${target.index}`);
    const rawCaption =
      asTrimmedText(item.caption ?? item.note ?? item.description) ??
      `Key moment from the video at ${formatTimestamp(target.timeSec)}.`;
    const caption = normalizeFrameCaption(rawCaption, 320);
    const box = normalizeBox2d(item.box_2d ?? item.bbox ?? item.bounding_box ?? item.box);
    selected.push({ ...target, label, caption, box_2d: box });
  }

  // Fill up to the minimum frame count when the model selects too few.
  const minFrames = Math.min(4, rawFrames.length);
  if (selected.length < minFrames) {
    for (const frame of rawFrames) {
      if (selected.length >= minFrames || selected.length >= 6) break;
      if (used.has(frame.index)) continue;
      used.add(frame.index);
      selected.push(fallbackFrame(frame));
    }
  }
  if (selected.length === 0) {
    for (const frame of rawFrames.slice(0, 6)) selected.push(fallbackFrame(frame));
  }
  selected.sort((a, b) => a.index - b.index);

  return {
    title: asTrimmedText(parsed.title ?? parsed.post_title, 120),
    summary: asTrimmedText(parsed.summary ?? parsed.description, 400),
    overview: asTrimmedText(parsed.overview ?? parsed.intro ?? parsed.lead, 2000),
    frames: selected.slice(0, 6),
    source: "gemini",
  };
}

async function analyzeFramesWithVision(
  frames: RawKeyframe[],
  transcript: string,
): Promise<VisionAnalysis> {
  if (frames.length === 0) return fallbackVisionAnalysis(frames);
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return fallbackVisionAnalysis(frames);

  const prompt = buildVisionPrompt(transcript, frames.length);
  const frameBuffers: Array<{ frame: RawKeyframe; base64: string }> = [];
  for (const frame of frames) {
    try {
      const data = await fsp.readFile(frame.rawPath);
      frameBuffers.push({ frame, base64: data.toString("base64") });
    } catch {
      // Skip unreadable frames.
    }
  }
  if (frameBuffers.length === 0) return fallbackVisionAnalysis(frames);

  for (const model of visionGeminiModels()) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const parts: Array<Record<string, unknown>> = [{ text: prompt }];
        for (let i = 0; i < frameBuffers.length; i += 1) {
          const { frame, base64 } = frameBuffers[i];
          parts.push({
            text: `Keyframe ${i + 1} (captured at ${formatTimestamp(frame.timeSec)}):`,
          });
          parts.push({
            inline_data: { mime_type: "image/png", data: base64 },
          });
        }
        const response = await fetch(
          `${GEMINI_API_BASE}/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify({
              contents: [{ role: "user", parts }],
              generationConfig: {
                responseMimeType: "application/json",
                temperature: 0.2,
                maxOutputTokens: 4096,
              },
            }),
            cache: "no-store",
            signal: AbortSignal.timeout(VISION_TIMEOUT_MS),
          },
        );
        if (!response.ok) {
          const errBody = await response.text().catch(() => "");
          if (isRateLimitOrQuotaError(response.status, errBody)) {
            console.warn(
              `[smart-post] Gemini vision rate-limited (HTTP ${response.status}); trying fallback.`,
            );
          }
          throw new Error(`Gemini vision failed: HTTP ${response.status}`);
        }
        const payload = (await response.json()) as unknown;
        const rawText = geminiResponseText(payload);
        if (!rawText.trim()) throw new Error("Gemini vision returned no content.");
        const parsed = parseJsonObject(rawText);
        return sanitizeVisionAnalysis(parsed, frames);
      } catch {
        // Retry the same model once, then try the next configured model.
      }
    }
  }

  return fallbackVisionAnalysis(frames);
}

// ---------------------------------------------------------------------------
// Video narrative + article assembly
// ---------------------------------------------------------------------------

function fallbackVideoNarrative(transcript: string): VideoNarrative {
  const cleaned = transcript.trim();
  if (!cleaned) {
    return {
      title: "Video Walkthrough",
      summary: "An annotated video walkthrough with key screenshots highlighted.",
      overview:
        "Browse the annotated screenshots below for the key moments from this video.",
    };
  }
  const plain = stripMarkdownForSummary(cleaned);
  const sentences = splitSentences(plain);
  const title = compactText(sentences[0] ?? plain, 72) || "Video Walkthrough";
  const summary = compactText(sentences.slice(0, 2).join(" ") || plain, 240);
  const overview = compactText(sentences.slice(0, 3).join(" ") || plain, 480);
  return { title, summary, overview };
}

async function buildVideoNarrative(
  transcript: string,
  frames: AnalyzedFrame[],
  vision: VisionAnalysis,
): Promise<VideoNarrative> {
  const fallback = fallbackVideoNarrative(transcript);
  let title = vision.title;
  let summary = vision.summary;
  let overview = vision.overview;

  if ((!title || !summary) && vision.source === "fallback" && process.env.GROQ_API_KEY?.trim()) {
    const frameNotes = frames
      .map((frame) => `- Frame ${frame.index} (${formatTimestamp(frame.timeSec)}): ${frame.label} — ${frame.caption}`)
      .join("\n");
    const parsed = await askTextLlmJson(
      `You are an editorial assistant for the Valley of the Commons community wiki at Commons Hub, Austria.
Write a concise title, 1-2 sentence summary, and short overview paragraph for a video post based on its transcript and keyframe notes. Stay grounded in the provided material.
Return only JSON with this shape: {"title": string, "summary": string, "overview": string}`,
      [
        `Transcript:\n"""\n${truncateText(transcript || "(no speech in video)", 6000)}\n"""`,
        "",
        `Keyframes:\n${frameNotes}`,
      ].join("\n"),
    );
    if (parsed) {
      title = title ?? asTrimmedText(parsed.title, 120);
      summary =
        summary ?? asTrimmedText(parsed.summary ?? parsed.description, 400);
      overview =
        overview ?? asTrimmedText(parsed.overview ?? parsed.intro ?? parsed.lead, 2000);
    }
  }

  return {
    title: title || fallback.title,
    summary: summary || fallback.summary,
    overview: overview || fallback.overview,
  };
}

function buildVideoMarkdown(params: {
  overview: string;
  transcript: string;
  frames: RenderedFrame[];
  relatedPosts: RelatedPost[];
  videoUrl: string;
}): string {
  const blocks: string[] = [];
  const overview = params.overview.trim();
  if (overview) {
    blocks.push(`## Overview\n\n${overview}`);
  }

  const frameBlocks = params.frames.map((frame, i) => {
    const label = normalizeFrameLabel(frame.label, `Scene ${i + 1}`);
    const caption = normalizeFrameCaption(frame.caption);
    const remainder = captionWithoutLeadingLabel(caption, label);
    const heading = `### ${i + 1}. ${label}${remainder ? ` — ${remainder}` : ""}`;
    const image = `![${escapeMarkdownAlt(label)}](${frame.imageUrl})`;
    const timestamp = `_(at ${formatTimestamp(frame.timeSec)})_`;
    return `${heading}\n\n${image}\n\n${timestamp}`;
  });
  if (frameBlocks.length > 0) {
    blocks.push(`## Annotated Screenshots\n\n${frameBlocks.join("\n\n")}`);
  }

  const transcript = params.transcript.trim();
  if (transcript) {
    blocks.push(`## Transcript\n\n${transcript}`);
  }

  if (params.relatedPosts.length > 0) {
    blocks.push(relatedSection(params.relatedPosts));
  }

  blocks.push(
    [
      "## Original Video Reference",
      "",
      `[Watch the original video](${params.videoUrl})`,
      "",
      `- Video URL: ${params.videoUrl}`,
    ].join("\n"),
  );

  return blocks.join("\n\n");
}

// ---------------------------------------------------------------------------
// Video post job
// ---------------------------------------------------------------------------

async function runVideoPostJob(jobId: string): Promise<void> {
  const job = getPostJob(jobId);
  if (!job) return;

  const jobDir = path.join(getMediaRoot(), "jobs", jobId);
  await fsp.mkdir(jobDir, { recursive: true });

  try {
    updatePostJob(jobId, { status: "processing", stage: "extracting_audio", errorMessage: null });

    // Stage 1 (15%): extract a 16 kHz mono WAV audio track (silent videos are fine).
    const audioPath = path.join(jobDir, "audio-16k.wav");
    const hasAudio = await extractAudioTrack(job.inputMediaPath, audioPath);
    updatePostJob(jobId, { stage: "transcribing", progress: 15 });

    // Stage 2 (30%): transcribe the audio track when present.
    let transcript = "";
    if (hasAudio) {
      try {
        const audioBuffer = await fsp.readFile(audioPath);
        transcript = await transcribeAudioBuffer(audioBuffer, "audio.wav", "audio/wav");
      } catch {
        transcript = "";
      }
      await fsp.unlink(audioPath).catch(() => undefined);
    }
    updatePostJob(jobId, { stage: "extracting_frames", progress: 30 });

    // Stage 3 (50%): probe duration and extract representative keyframes.
    const duration = await probeDuration(job.inputMediaPath);
    const rawFrames = await extractKeyframes(job.inputMediaPath, jobDir, duration);
    if (rawFrames.length === 0) {
      throw new Error("Could not extract video frames from the uploaded file. Ensure it is a valid video.");
    }
    updatePostJob(jobId, { stage: "analyzing_frames", progress: 50 });

    // Stage 4 (70%): analyze the keyframes with multimodal vision.
    const vision = await analyzeFramesWithVision(rawFrames, transcript);
    updatePostJob(jobId, { stage: "rendering_screenshots", progress: 70 });

    // Stage 5 (85%): render annotated screenshots with Pillow.
    const renderedFrames: RenderedFrame[] = [];
    for (const frame of vision.frames) {
      const annotatedPath = path.join(jobDir, `frame-${frame.index}-annotated.png`);
      await renderAnnotatedFrame(frame.rawPath, annotatedPath, frame.box_2d, frame.label);
      renderedFrames.push({
        ...frame,
        annotatedPath,
        imageUrl: `/api/media/jobs/${jobId}/frame-${frame.index}-annotated.png`,
      });
    }
    if (renderedFrames.length === 0) {
      throw new Error("Could not render annotated screenshots from the video.");
    }
    updatePostJob(jobId, { stage: "writing_post", progress: 85 });

    // Stage 6 (95%): write the structured article with related posts.
    const narrative = await buildVideoNarrative(transcript, renderedFrames, vision);
    const relatedPosts = await findRelatedPosts({
      title: narrative.title,
      summary: narrative.summary,
      content: [
        transcript,
        ...renderedFrames.map((frame) => `${frame.label}: ${frame.caption}`),
      ].join("\n"),
    });

    const sourceExt =
      path.extname(job.inputMediaPath).replace(/^\./, "").toLowerCase() || "mp4";
    const videoUrl = job.inputMediaUrl || `/api/media/jobs/${jobId}/source.${sourceExt}`;
    const markdown = buildVideoMarkdown({
      overview: narrative.overview,
      transcript,
      frames: renderedFrames,
      relatedPosts,
      videoUrl,
    });

    const framesResult = renderedFrames.map((frame) => ({
      index: frame.index,
      time_sec: frame.timeSec,
      timeSec: frame.timeSec,
      image_url: frame.imageUrl,
      imageUrl: frame.imageUrl,
      url: frame.imageUrl,
      label: frame.label,
      caption: frame.caption,
      box_2d: frame.box_2d,
      box2d: frame.box_2d,
    }));

    const result = {
      title: narrative.title,
      summary: narrative.summary,
      overview: narrative.overview,
      markdown,
      content_markdown: markdown,
      transcript,
      duration_sec: duration,
      durationSec: duration,
      video_url: videoUrl,
      videoUrl,
      frames: framesResult,
      screenshots: framesResult,
      related_posts: relatedPosts,
      relatedPosts,
      analysis_source: vision.source,
      analysisSource: vision.source,
    };

    updatePostJob(jobId, { stage: "finalizing", progress: 95 });

    // Stage 7 (100%): mark the job ready.
    updatePostJob(jobId, {
      status: "ready",
      stage: "ready",
      progress: 100,
      resultJson: JSON.stringify(result),
      errorMessage: null,
    });
  } catch (error) {
    await fsp.unlink(path.join(jobDir, "audio-16k.wav")).catch(() => undefined);
    failPostJob(jobId, error);
  }
}

/** Starts the detached video post pipeline. Never tied to an HTTP request. */
export function enqueueVideoPostJob(jobId: string): void {
  void Promise.resolve()
    .then(() => runVideoPostJob(jobId))
    .catch((error) => failPostJob(jobId, error));
}

/** Exposed for jobs/tests that need the job record alongside pipeline helpers. */
export function getPostJobForPipeline(jobId: string): PostJob | null {
  return getPostJob(jobId);
}
