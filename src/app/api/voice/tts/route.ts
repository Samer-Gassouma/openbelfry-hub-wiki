import { NextRequest } from "next/server";

import { errorJson, readJsonObject } from "@/lib/api-helpers";
import { getVoiceEngineUrl, stripMarkdownForSpeech } from "@/lib/voice-utils";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VOICE_ENGINE_TIMEOUT_MS = 25_000;

/**
 * POST /api/voice/tts — accepts JSON `{ text }`, cleans markdown for speech,
 * and proxies synthesis to the voice engine (Edge-TTS MP3 primary, local
 * Piper WAV fallback), passing through Content-Type and X-TTS-Provider.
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

  try {
    const response = await fetch(`${getVoiceEngineUrl()}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: cleaned }),
      cache: "no-store",
      signal: AbortSignal.timeout(VOICE_ENGINE_TIMEOUT_MS),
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
