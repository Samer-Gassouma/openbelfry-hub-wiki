import { NextRequest, NextResponse } from "next/server";

import { errorJson, getUnifiedRequestAuth, NO_STORE, readJsonObject } from "@/lib/api-helpers";
import {
  formatLiveEventsKnowledgeText,
  getLiveBelfryEvents,
  getLiveEventSources,
  type LiveBelfryEvent,
  type LiveEventSource,
} from "@/lib/belfry-events";
import {
  buildEventTimeframeAnswer,
  buildFallbackChatResponse,
  buildGroundedSystemPrompt,
  buildInventoryChatResult,
  buildRetrievalQuery,
  findKeywordMatchedPages,
  parseAndValidateChatResponse,
  REFUSAL_MESSAGE,
  sanitizeHistory,
  type ChatHistoryItem,
  type ChatMode,
  type ChatResponseBody,
  type ChatSource,
  type GroundedChatResult,
} from "@/lib/chat-grounding";
import { listWikiPages, type WikiPage } from "@/lib/db";
import { fetchFallbackVoice, isRateLimitOrQuotaError } from "@/lib/fallback-fetch";
import { formatInventoryForChat } from "@/lib/inventory";
import { ensurePgHydrated } from "@/lib/pg";
import { findRelatedPages } from "@/lib/related";
import { canAccessRole } from "@/lib/rbac";
import { getWebsiteKnowledgeText } from "@/lib/website-knowledge";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_TIMEOUT_MS = 30_000;
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_GROQ_CHAT_MODEL = "openai/gpt-oss-20b";
const GROQ_CHAT_TIMEOUT_MS = 12_000;
const RELATED_RETRIEVAL_TIMEOUT_MS = 3_000;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const MAX_RETRIEVED_PAGES = 5;

const TRANSCRIPTION_PROMPT = `Transcribe the exact spoken English question in this audio recording.
Return only the plain transcript text with no quotes, no labels, and no commentary.
If no clear spoken English question is audible, return an empty string.`;

function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

function getGroqChatModel(): string {
  return process.env.GROQ_CHAT_MODEL?.trim() || DEFAULT_GROQ_CHAT_MODEL;
}

function parseChatMode(raw: unknown): ChatMode {
  return raw === "voice" ? "voice" : "text";
}

interface ChatRequestBody {
  message: string;
  history: ChatHistoryItem[];
  mode: ChatMode;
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
    const mode = parseChatMode(form.get("mode"));
    return { message, history, mode, audio };
  }

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const history = sanitizeHistory(body.history);
  return { message, history, mode: parseChatMode(body.mode), audio: null };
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
    const body = await response.text().catch(() => "");
    if (isRateLimitOrQuotaError(response.status, body)) {
      console.warn(
        `[chat] Gemini transcription rate-limited (HTTP ${response.status}); falling back to local voice engine.`,
      );
    }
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

async function transcribeWithLocalVoice(audio: File): Promise<string> {
  const form = new FormData();
  form.append("audio", audio, audio.name || "audio.webm");
  const response = await fetchFallbackVoice("/stt", {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    throw new Error(`voice-engine STT failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { text?: unknown };
  return typeof payload.text === "string" ? payload.text.trim() : "";
}

async function findRelatedPagesWithTimeout(question: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      findRelatedPages({ title: question, content: question }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("related_retrieval_timeout")),
          RELATED_RETRIEVAL_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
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
    const related = await findRelatedPagesWithTimeout(question);
    for (const match of related.matches) {
      add(bySlug.get(match.slug));
    }
  } catch {
    // Qdrant/embedding lags or fails: direct keyword retrieval kicks in below.
  }

  for (const page of findKeywordMatchedPages(question, accessiblePages)) {
    if (retrieved.length >= MAX_RETRIEVED_PAGES) break;
    add(page);
  }
  return retrieved;
}

async function answerWithGroq(
  apiKey: string,
  systemPrompt: string,
  question: string,
  history: ChatHistoryItem[],
  retrievedPages: WikiPage[],
  liveEventSources: LiveEventSource[],
): Promise<GroundedChatResult> {
  const messages = [
    { role: "system", content: systemPrompt },
    ...history.map((item) => ({ role: item.role, content: item.content })),
    { role: "user", content: question },
  ];
  const response = await fetch(GROQ_CHAT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: getGroqChatModel(),
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(GROQ_CHAT_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    if (isRateLimitOrQuotaError(response.status, body)) {
      console.warn(
        `[chat] Groq chat rate-limited (HTTP ${response.status}); falling back to grounded local answer.`,
      );
    }
    throw new Error(`Groq chat failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const rawText = payload.choices?.[0]?.message?.content;
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("Groq chat returned no content.");
  }
  return parseAndValidateChatResponse(rawText, retrievedPages, liveEventSources);
}

async function answerWithGemini(
  apiKey: string,
  question: string,
  history: ChatHistoryItem[],
  retrievedPages: WikiPage[],
  mode: ChatMode,
  liveEventsText: string,
  liveEventSources: LiveEventSource[],
  inventoryText = "",
): Promise<GroundedChatResult> {
  const systemPrompt = buildGroundedSystemPrompt(
    getWebsiteKnowledgeText(),
    retrievedPages,
    mode,
    liveEventsText,
    inventoryText,
  );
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
    const body = await response.text().catch(() => "");
    if (isRateLimitOrQuotaError(response.status, body)) {
      console.warn(
        `[chat] Gemini generateContent rate-limited (HTTP ${response.status}); falling back to grounded local answer.`,
      );
    }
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
  return parseAndValidateChatResponse(rawText, retrievedPages, liveEventSources);
}

/**
 * If the model refused a timeframe-specific event question ("What events are
 * happening this week?") but the live feed has upcoming events, replace the
 * refusal with a grounded "none in that timeframe, next upcoming event is ..."
 * answer instead.
 */
function overrideEventTimeframeRefusal(
  result: GroundedChatResult,
  question: string,
  liveEvents: LiveBelfryEvent[],
): GroundedChatResult {
  if (result.grounded && result.answer !== REFUSAL_MESSAGE) return result;
  return buildEventTimeframeAnswer(question, liveEvents) ?? result;
}

function fallbackBody(
  question: string,
  websiteText: string,
  accessiblePages: WikiPage[],
  liveEvents: LiveBelfryEvent[],
  transcript: string | undefined,
  inventoryText = "",
): ChatResponseBody {
  const fallback = buildFallbackChatResponse(
    question,
    websiteText,
    accessiblePages,
    liveEvents,
    inventoryText,
  );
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
  const { message: initialMessage, history, mode, audio } = parsedBody;

  let message = initialMessage;
  let transcript: string | undefined;

  if (audio) {
    const audioError = validateAudio(audio);
    if (audioError) return audioError;
    let transcribed = "";
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (apiKey) {
      try {
        transcribed = await transcribeAudio(audio, apiKey);
      } catch {
        transcribed = "";
      }
    }
    if (!transcribed) {
      try {
        transcribed = await transcribeWithLocalVoice(audio);
      } catch {
        transcribed = "";
      }
    }
    if (!transcribed) {
      return errorJson(
        apiKey ? 400 : 503,
        apiKey ? "transcription_failed" : "voice_unavailable",
        apiKey
          ? "Could not transcribe the audio recording. Please try again."
          : "Voice input is unavailable because no speech-to-text provider is configured.",
      );
    }
    transcript = transcribed;
    message = transcribed;
  }

  const question = message.trim();
  if (!question) {
    return errorJson(400, "empty_message", "Please enter a question.");
  }

  await ensurePgHydrated();
  const auth = await getUnifiedRequestAuth(request);
  const accessiblePages = listWikiPages({ status: "published" }).filter((page) =>
    canAccessRole(auth.role, page.requiredRole),
  );
  // Enrich retrieval for short/pronoun follow-ups using sanitized history,
  // while the answer itself stays strictly grounded in retrieved pages.
  const retrievalQuery = buildRetrievalQuery(question, history);
  const [retrievedPages, liveEvents] = await Promise.all([
    retrievePages(retrievalQuery, accessiblePages),
    getLiveBelfryEvents(),
  ]);
  const websiteText = getWebsiteKnowledgeText();
  const liveEventsText = formatLiveEventsKnowledgeText(liveEvents);
  const liveEventSources = getLiveEventSources(liveEvents);
  const inventoryText = formatInventoryForChat();
  const inventoryResult = buildInventoryChatResult(retrievalQuery, accessiblePages);

  // Make sure the wiki post linked to a matched inventory item/category is
  // available to cite in the LLM prompt even if semantic/keyword retrieval missed it.
  const citablePages = [...retrievedPages];
  if (inventoryResult) {
    for (const source of inventoryResult.sources) {
      if (source.kind !== "wiki" || !source.slug) continue;
      if (citablePages.some((page) => page.slug === source.slug)) continue;
      const page = accessiblePages.find((candidate) => candidate.slug === source.slug);
      if (page) citablePages.push(page);
    }
  }
  const resolveResult = (result: GroundedChatResult): GroundedChatResult => {
    if (result.grounded) return result;
    if (inventoryResult && result.answer === REFUSAL_MESSAGE) return inventoryResult;
    return result;
  };

  // Cloud primary: Groq Chat Completions when configured.
  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    try {
      const systemPrompt = buildGroundedSystemPrompt(
        websiteText,
        citablePages,
        mode,
        liveEventsText,
        inventoryText,
      );
      const result = resolveResult(
        overrideEventTimeframeRefusal(
          await answerWithGroq(
            groqKey,
            systemPrompt,
            question,
            history,
            citablePages,
            liveEventSources,
          ),
          question,
          liveEvents,
        ),
      );
      const body: ChatResponseBody = {
        ...result,
        ...(transcript ? { transcript } : {}),
        mode: "groq",
      };
      return NextResponse.json(body, { status: 200, headers: NO_STORE });
    } catch {
      // Rate-limited, timed out, or failed: fall through to Gemini.
    }
  }

  // Secondary cloud provider: Gemini when configured.
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    try {
      const result = resolveResult(
        overrideEventTimeframeRefusal(
          await answerWithGemini(
            geminiKey,
            question,
            history,
            citablePages,
            mode,
            liveEventsText,
            liveEventSources,
            inventoryText,
          ),
          question,
          liveEvents,
        ),
      );
      const body: ChatResponseBody = {
        ...result,
        ...(transcript ? { transcript } : {}),
        mode: "gemini",
      };
      return NextResponse.json(body, { status: 200, headers: NO_STORE });
    } catch {
      // Rate-limited, timed out, or failed: fall through to the grounded local answer.
    }
  }

  return NextResponse.json(
    fallbackBody(
      retrievalQuery,
      websiteText,
      accessiblePages,
      liveEvents,
      transcript,
      inventoryText,
    ),
    { status: 200, headers: NO_STORE },
  );
}
