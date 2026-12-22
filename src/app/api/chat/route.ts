import { NextRequest, NextResponse } from "next/server";

import { errorJson, getRequestAuth, NO_STORE, readJsonObject } from "@/lib/api-helpers";
import {
  buildFallbackChatResponse,
  buildGroundedSystemPrompt,
  buildRetrievalQuery,
  findKeywordMatchedPages,
  parseAndValidateChatResponse,
  sanitizeHistory,
  type ChatHistoryItem,
  type ChatResponseBody,
  type ChatSource,
  type GroundedChatResult,
} from "@/lib/chat-grounding";
import { listWikiPages, type WikiPage } from "@/lib/db";
import { findRelatedPages } from "@/lib/related";
import { canAccessRole } from "@/lib/rbac";
import { getWebsiteKnowledgeText } from "@/lib/website-knowledge";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_TIMEOUT_MS = 30_000;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const MAX_RETRIEVED_PAGES = 5;

const TRANSCRIPTION_PROMPT = `Transcribe the exact spoken English question in this audio recording.
Return only the plain transcript text with no quotes, no labels, and no commentary.
If no clear spoken English question is audible, return an empty string.`;

function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

interface ChatRequestBody {
  message: string;
  history: ChatHistoryItem[];
  audio: File | null;
}

async function parseRequestBody(request: NextRequest): Promise<ChatRequestBody | NextResponse> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();

  if (contentType.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return errorJson(400, "invalid_form", "Expected multipart/form-data.");
    }
    const messageRaw = form.get("message");
    const message = typeof messageRaw === "string" ? messageRaw.trim() : "";
    const historyRaw = form.get("history");
    let history: ChatHistoryItem[] = [];
    if (typeof historyRaw === "string" && historyRaw.trim()) {
      try {
        history = sanitizeHistory(JSON.parse(historyRaw));
      } catch {
        history = [];
      }
    }
    const audioRaw = form.get("audio");
    const audio = audioRaw instanceof File ? audioRaw : null;
    return { message, history, audio };
  }

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const history = sanitizeHistory(body.history);
  return { message, history, audio: null };
}

function validateAudio(audio: File): NextResponse | null {
  if (audio.size === 0) {
    return errorJson(400, "empty_audio", "The audio recording is empty.");
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return errorJson(413, "audio_too_large", "Audio exceeds the 15 MB limit.");
  }
  const mime = (audio.type || "").toLowerCase();
  const supported =
    mime.startsWith("audio/") || mime === "video/webm" || mime.startsWith("video/webm;");
  if (!supported) {
    return errorJson(415, "unsupported_audio_type", "Audio must be audio/* or video/webm.");
  }
  return null;
}

async function transcribeAudio(audio: File, apiKey: string): Promise<string> {
  const buffer = Buffer.from(await audio.arrayBuffer());
  const mimeType = (audio.type || "audio/webm").toLowerCase();
  const response = await fetch(
    `${GEMINI_API_BASE}/v1beta/models/${getGeminiModel()}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                inline_data: {
                  mime_type: mimeType,
                  data: buffer.toString("base64"),
                },
              },
              { text: TRANSCRIPTION_PROMPT },
            ],
          },
        ],
        generationConfig: { temperature: 0 },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    throw new Error(`Gemini transcription failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = (payload.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim();
  return text.replace(/^["'“”]+|["'“”]+$/g, "").trim();
}

async function retrievePages(
  question: string,
  accessiblePages: WikiPage[],
): Promise<WikiPage[]> {
  const bySlug = new Map(accessiblePages.map((page) => [page.slug, page]));
  const retrieved: WikiPage[] = [];
  const seen = new Set<string>();
  const add = (page: WikiPage | undefined): void => {
    if (!page || seen.has(page.slug) || retrieved.length >= MAX_RETRIEVED_PAGES) return;
    seen.add(page.slug);
    retrieved.push(page);
  };

  try {
    const related = await findRelatedPages({ title: question, content: question });
    for (const match of related.matches) {
      add(bySlug.get(match.slug));
    }
  } catch {
    // Direct keyword matches below still populate retrieval.
  }

  for (const page of findKeywordMatchedPages(question, accessiblePages)) {
    if (retrieved.length >= MAX_RETRIEVED_PAGES) break;
    add(page);
  }
  return retrieved;
}

async function answerWithGemini(
  apiKey: string,
  question: string,
  history: ChatHistoryItem[],
  retrievedPages: WikiPage[],
): Promise<GroundedChatResult> {
  const systemPrompt = buildGroundedSystemPrompt(getWebsiteKnowledgeText(), retrievedPages);
  const historyContents = history.map((item) => ({
    role: item.role === "assistant" ? "model" : "user",
    parts: [{ text: item.content }],
  }));
  const contents = [
    ...historyContents,
    { role: "user", parts: [{ text: question }] },
  ];

  const response = await fetch(
    `${GEMINI_API_BASE}/v1beta/models/${getGeminiModel()}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { role: "user", parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.1,
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    throw new Error(`Gemini generateContent failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText = (payload.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");
  if (!rawText.trim()) {
    throw new Error("Gemini returned no content.");
  }
  return parseAndValidateChatResponse(rawText, retrievedPages);
}

function fallbackBody(
  question: string,
  websiteText: string,
  accessiblePages: WikiPage[],
  transcript: string | undefined,
): ChatResponseBody {
  const fallback = buildFallbackChatResponse(question, websiteText, accessiblePages);
  const sources: ChatSource[] = fallback.sources;
  return {
    answer: fallback.answer,
    grounded: fallback.grounded,
    sources,
    ...(transcript ? { transcript } : {}),
    mode: "fallback",
  };
}

/**
 * POST /api/chat — grounded English text + voice chat over the official
 * Valley of the Commons website facts and the accessible wiki pages.
 */
export async function POST(request: NextRequest) {
  const parsedBody = await parseRequestBody(request);
  if (parsedBody instanceof NextResponse) return parsedBody;
  const { message: initialMessage, history, audio } = parsedBody;

  let message = initialMessage;
  let transcript: string | undefined;

  if (audio) {
    const audioError = validateAudio(audio);
    if (audioError) return audioError;
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return errorJson(
        503,
        "voice_unavailable",
        "Voice input is unavailable because GEMINI_API_KEY is not configured.",
      );
    }
    try {
      const transcribed = await transcribeAudio(audio, apiKey);
      if (!transcribed) {
        return errorJson(
          400,
          "transcription_failed",
          "Could not transcribe any spoken English question from the audio.",
        );
      }
      transcript = transcribed;
      message = transcribed;
    } catch {
      return errorJson(
        400,
        "transcription_failed",
        "Could not transcribe the audio recording. Please try again.",
      );
    }
  }

  const question = message.trim();
  if (!question) {
    return errorJson(400, "empty_message", "Please enter a question.");
  }

  const auth = getRequestAuth(request);
  const accessiblePages = listWikiPages({ status: "published" }).filter((page) =>
    canAccessRole(auth.role, page.requiredRole),
  );
  // Enrich retrieval for short/pronoun follow-ups using sanitized history,
  // while the answer itself stays strictly grounded in retrieved pages.
  const retrievalQuery = buildRetrievalQuery(question, history);
  const retrievedPages = await retrievePages(retrievalQuery, accessiblePages);
  const websiteText = getWebsiteKnowledgeText();

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      fallbackBody(retrievalQuery, websiteText, accessiblePages, transcript),
      { status: 200, headers: NO_STORE },
    );
  }

  try {
    const result = await answerWithGemini(apiKey, question, history, retrievedPages);
    const body: ChatResponseBody = {
      ...result,
      ...(transcript ? { transcript } : {}),
      mode: "gemini",
    };
    return NextResponse.json(body, { status: 200, headers: NO_STORE });
  } catch {
    return NextResponse.json(
      fallbackBody(retrievalQuery, websiteText, accessiblePages, transcript),
      { status: 200, headers: NO_STORE },
    );
  }
}
