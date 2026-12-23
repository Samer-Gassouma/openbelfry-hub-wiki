import { NextRequest, NextResponse } from "next/server";

import { errorJson, NO_STORE } from "@/lib/api-helpers";
import {
  fetchFallbackVoice,
  isRateLimitOrQuotaError,
} from "@/lib/fallback-fetch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const VOICE_ENGINE_TIMEOUT_MS = 25_000;
const GEMINI_TIMEOUT_MS = 30_000;
const GROQ_TIMEOUT_MS = 15_000;
const GROQ_STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_STT_MODEL = "whisper-large-v3-turbo";

function audioExtension(audio: File): string {
  const type = (audio.type || "").toLowerCase();
  if (type.includes("wav")) return "wav";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  if (type.includes("mp4") || type.includes("m4a")) return "m4a";
  if (type.includes("ogg")) return "ogg";
  return "webm";
}

async function transcribeWithGroq(audio: File, apiKey: string): Promise<string> {
  const form = new FormData();
  form.append("file", audio, audio.name || `audio.${audioExtension(audio)}`);
  form.append("model", GROQ_STT_MODEL);
  form.append("language", "en");
  form.append("response_format", "json");
  const response = await fetch(GROQ_STT_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    cache: "no-store",
    signal: AbortSignal.timeout(GROQ_TIMEOUT_MS),
  });
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    if (isRateLimitOrQuotaError(response.status, bodyText)) {
      console.warn(
        `[voice] Groq STT rate-limited/quota error (HTTP ${response.status}); falling back to local voice engine.`,
      );
    }
    throw new Error(`Groq transcription failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { text?: unknown };
  return typeof payload.text === "string" ? payload.text.trim() : "";
}

const TRANSCRIPTION_PROMPT = `Transcribe the exact spoken English question in this audio recording.
Return only the plain transcript text with no quotes, no labels, and no commentary.
If no clear spoken English question is audible, return an empty string.`;

function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

async function transcribeWithGemini(audio: File, apiKey: string): Promise<string> {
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

async function transcribeWithVoiceEngine(audio: File): Promise<string> {
  const form = new FormData();
  form.append("audio", audio, audio.name || "audio.webm");
  const response = await fetchFallbackVoice("/stt", {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(VOICE_ENGINE_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`voice-engine STT failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { text?: unknown };
  return typeof payload.text === "string" ? payload.text.trim() : "";
}

/**
 * POST /api/voice/stt — accepts multipart/form-data `audio` and transcribes via
 * Groq Whisper (primary, when configured), the local Faster-Whisper voice engine
 * (automatic fallback), and Gemini inline audio (last resort).
 */
export async function POST(request: NextRequest) {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.includes("multipart/form-data")) {
    return errorJson(400, "invalid_form", "Expected multipart/form-data with an audio field.");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorJson(400, "invalid_form", "Expected multipart/form-data with an audio field.");
  }

  const audioRaw = form.get("audio");
  if (!(audioRaw instanceof File)) {
    return errorJson(400, "missing_audio", "An audio file is required.");
  }
  if (audioRaw.size === 0) {
    return errorJson(400, "empty_audio", "The audio recording is empty.");
  }
  if (audioRaw.size > MAX_AUDIO_BYTES) {
    return errorJson(413, "audio_too_large", "Audio exceeds the 15 MB limit.");
  }

  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    try {
      const text = await transcribeWithGroq(audioRaw, groqKey);
      if (text) {
        return NextResponse.json(
          { text, provider: "groq", fallbackUsed: false },
          { status: 200, headers: NO_STORE },
        );
      }
    } catch {
      // Fall through to the local voice engine.
    }
  }

  try {
    const text = await transcribeWithVoiceEngine(audioRaw);
    return NextResponse.json(
      { text, provider: "local-voice-engine", fallbackUsed: true },
      { status: 200, headers: NO_STORE },
    );
  } catch {
    // Fall through to Gemini transcription.
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey) {
    try {
      const text = await transcribeWithGemini(audioRaw, apiKey);
      return NextResponse.json(
        { text, provider: "gemini", fallbackUsed: true },
        { status: 200, headers: NO_STORE },
      );
    } catch {
      // Fall through to the 503 below.
    }
  }

  return errorJson(
    503,
    "voice_unavailable",
    "Voice transcription is unavailable right now. Please try again or type your question.",
  );
}
