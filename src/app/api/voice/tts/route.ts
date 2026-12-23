import { NextRequest } from "next/server";

import { errorJson, readJsonObject } from "@/lib/api-helpers";
import { fallbackHeaders, fetchFallbackVoice } from "@/lib/fallback-fetch";
import { stripMarkdownForSpeech } from "@/lib/voice-utils";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VOICE_ENGINE_TIMEOUT_MS = 25_000;
const MIN_PITCH_SEMITONES = -6;
const MAX_PITCH_SEMITONES = 6;

function normalizePitch(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const clamped = Math.min(
    MAX_PITCH_SEMITONES,
    Math.max(MIN_PITCH_SEMITONES, value),
  );
  const rounded = Math.round(clamped * 10) / 10;
  return rounded === 0 ? 0 : rounded;
}

/**
 * POST /api/voice/tts — accepts JSON `{ text, pitch? }`, cleans markdown for
 * speech, and proxies synthesis to the voice engine (local preloaded Piper WAV
 * primary; Edge-TTS MP3 only as an env opt-in fallback), passing through
 * Content-Type and X-TTS-Provider. Optional `pitch` is in semitones (-6..6).
 * Clients split replies into short chunks for streaming.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object with a text field.");
  }
  if (typeof body.text !== "string" || !body.text.trim()) {
    return errorJson(400, "empty_text", "A non-empty text field is required.");
  }

  const cleaned = stripMarkdownForSpeech(body.text);
  if (!cleaned) {
    return errorJson(400, "empty_text", "Nothing speakable remains after cleaning the text.");
  }

  const pitch = normalizePitch(body.pitch);

  try {
    // Abort upstream synthesis as soon as the client interrupts playback.
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(VOICE_ENGINE_TIMEOUT_MS),
    ]);
    const response = await fetchFallbackVoice("/tts", {
      method: "POST",
      headers: fallbackHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(pitch !== 0 ? { text: cleaned, pitch } : { text: cleaned }),
      signal,
    });
    if (!response.ok) {
      throw new Error(`voice-engine TTS failed: HTTP ${response.status}`);
    }
    const audio = await response.arrayBuffer();
    if (audio.byteLength === 0) {
      throw new Error("voice-engine TTS returned empty audio");
    }
    const contentType = response.headers.get("content-type")?.trim() || "audio/wav";
    const provider = response.headers.get("x-tts-provider")?.trim();
    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    };
    if (provider) {
      headers["X-TTS-Provider"] = provider;
    }
    return new Response(audio, {
      status: 200,
      headers,
    });
  } catch {
    return errorJson(
      503,
      "voice_unavailable",
      "Spoken audio is unavailable right now. Please try again.",
    );
  }
}
