import { NextRequest } from "next/server";

import { errorJson, readJsonObject } from "@/lib/api-helpers";
import { getVoiceEngineUrl, stripMarkdownForSpeech } from "@/lib/voice-utils";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VOICE_ENGINE_TIMEOUT_MS = 25_000;

/**
 * POST /api/voice/tts — accepts JSON `{ text }`, cleans markdown for speech,
 * and proxies synthesis to the local Piper voice engine, returning audio/wav.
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
    const wav = await response.arrayBuffer();
    if (wav.byteLength === 0) {
      throw new Error("voice-engine TTS returned empty audio");
    }
    return new Response(wav, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return errorJson(
      503,
      "voice_unavailable",
      "Spoken audio is unavailable right now. Please try again.",
    );
  }
}
