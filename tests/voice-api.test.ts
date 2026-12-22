import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { POST as sttPost } from "@/app/api/voice/stt/route";
import { POST as ttsPost } from "@/app/api/voice/tts/route";
import {
  getVoiceEngineUrl,
  MAX_TTS_CHARS,
  stripMarkdownForSpeech,
} from "@/lib/voice-utils";

const BASE = "http://localhost:3000";

function makeJsonRequest(path: string, body: unknown): NextRequest {
  return new NextRequest(new URL(path, BASE), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("stripMarkdownForSpeech", () => {
  it("converts markdown links and images to their labels", () => {
    expect(
      stripMarkdownForSpeech(
        "See [Community Kitchen](/wiki/community-kitchen) and ![Guide portrait](/avatar/guide.jpg).",
      ),
    ).toBe("See Community Kitchen and Guide portrait.");
  });

  it("removes fenced code blocks and strips inline code backticks", () => {
    const input = "Run `npm test` now.\n```ts\nconst answer = 42;\n```\nThanks!";
    expect(stripMarkdownForSpeech(input)).toBe("Run npm test now. Thanks!");
  });

  it("strips heading markers", () => {
    expect(stripMarkdownForSpeech("# Welcome\n## Visiting tips\nBody text")).toBe(
      "Welcome Visiting tips Body text",
    );
  });

  it("strips bold and italic emphasis markers", () => {
    expect(stripMarkdownForSpeech("This is **bold**, *italic*, and _emphasized_ text.")).toBe(
      "This is bold, italic, and emphasized text.",
    );
  });

  it("strips blockquotes and list bullets and collapses whitespace", () => {
    const input = "> A quiet rule\n- First item\n* Second item\n1. Third item";
    expect(stripMarkdownForSpeech(input)).toBe("A quiet rule First item Second item Third item");
  });

  it("collapses repeated whitespace and trims", () => {
    expect(stripMarkdownForSpeech("  Hello   there \n\n  friend  ")).toBe("Hello there friend");
  });

  it("caps the cleaned speech text at MAX_TTS_CHARS", () => {
    const result = stripMarkdownForSpeech("a".repeat(MAX_TTS_CHARS + 500));
    expect(result).toHaveLength(MAX_TTS_CHARS);
    expect(result.length).toBeLessThanOrEqual(MAX_TTS_CHARS);
  });
});

describe("getVoiceEngineUrl", () => {
  it("defaults to the local voice engine and strips trailing slashes", () => {
    vi.stubEnv("VOICE_ENGINE_URL", "");
    expect(getVoiceEngineUrl()).toBe("http://127.0.0.1:8001");
    vi.stubEnv("VOICE_ENGINE_URL", "http://voice-engine:8001///");
    expect(getVoiceEngineUrl()).toBe("http://voice-engine:8001");
  });
});

describe("POST /api/voice/tts validation", () => {
  it("returns 400 for an empty text field", async () => {
    const response = await ttsPost(makeJsonRequest("/api/voice/tts", { text: "   " }));
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).error).toBe("empty_text");
  });

  it("returns 400 when the text field is missing", async () => {
    const response = await ttsPost(makeJsonRequest("/api/voice/tts", {}));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("empty_text");
  });

  it("returns 400 for malformed JSON", async () => {
    const response = await ttsPost(makeJsonRequest("/api/voice/tts", "not-json"));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("invalid_body");
  });

  it("returns 400 when nothing speakable remains after cleaning markdown", async () => {
    const response = await ttsPost(
      makeJsonRequest("/api/voice/tts", { text: "```js\nconst hidden = true;\n```" }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("empty_text");
  });

  it("forwards cleaned text to the voice engine and returns audio/wav", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("http://voice-engine:8001/tts");
      expect(init?.method).toBe("POST");
      return new Response(new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]), {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("VOICE_ENGINE_URL", "http://voice-engine:8001");

    const response = await ttsPost(
      makeJsonRequest("/api/voice/tts", { text: "## Hi **there**\n[Wiki](/wiki/home)" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.arrayBuffer()).byteLength).toBe(8);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0];
    expect(call?.[0]).toBe("http://voice-engine:8001/tts");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ text: "Hi there Wiki" });
  });

  it("passes through Edge-TTS audio/mpeg and X-TTS-Provider header", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0]), {
          status: 200,
          headers: {
            "Content-Type": "audio/mpeg",
            "X-TTS-Provider": "edge-tts",
          },
        }),
      ),
    );
    vi.stubEnv("VOICE_ENGINE_URL", "http://voice-engine:8001");

    const response = await ttsPost(
      makeJsonRequest("/api/voice/tts", { text: "Hello from the valley." }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("x-tts-provider")).toBe("edge-tts");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.arrayBuffer()).byteLength).toBe(8);
  });

  it("defaults to audio/wav when upstream omits Content-Type", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]), {
          status: 200,
          headers: { "X-TTS-Provider": "piper-local" },
        }),
      ),
    );
    vi.stubEnv("VOICE_ENGINE_URL", "http://voice-engine:8001");

    const response = await ttsPost(
      makeJsonRequest("/api/voice/tts", { text: "Local fallback voice." }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    expect(response.headers.get("x-tts-provider")).toBe("piper-local");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("POST /api/voice/stt validation", () => {
  it("returns 400 when the audio field is missing", async () => {
    const form = new FormData();
    form.append("note", "no audio attached");
    const request = new NextRequest(new URL("/api/voice/stt", BASE), {
      method: "POST",
      body: form,
    });
    const response = await sttPost(request);
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).error).toBe("missing_audio");
  });

  it("returns 400 for a non-multipart request", async () => {
    const response = await sttPost(makeJsonRequest("/api/voice/stt", { audio: "nope" }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("invalid_form");
  });

  it("returns 400 for an empty audio file", async () => {
    const form = new FormData();
    form.append("audio", new File([], "empty.webm", { type: "audio/webm" }));
    const request = new NextRequest(new URL("/api/voice/stt", BASE), {
      method: "POST",
      body: form,
    });
    const response = await sttPost(request);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("empty_audio");
  });
});

function makeAudioRequest(): NextRequest {
  const form = new FormData();
  form.append("audio", new File([new Uint8Array([1, 2, 3, 4])], "question.webm", {
    type: "audio/webm",
  }));
  return new NextRequest(new URL("/api/voice/stt", BASE), {
    method: "POST",
    body: form,
  });
}

describe("POST /api/voice/stt providers", () => {
  it("uses Groq Whisper as the primary STT provider when configured", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-key");
    vi.stubEnv("VOICE_ENGINE_URL", "http://voice-engine:8001");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
      expect(init?.method).toBe("POST");
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer test-groq-key");
      const body = init?.body;
      expect(body).toBeInstanceOf(FormData);
      const form = body as FormData;
      expect(form.get("model")).toBe("whisper-large-v3-turbo");
      expect(form.get("language")).toBe("en");
      expect(form.get("response_format")).toBe("json");
      const file = form.get("file");
      expect(file).toBeInstanceOf(File);
      expect((file as File).name).toMatch(/\.(webm|wav)$/);
      return new Response(JSON.stringify({ text: "  Where is the kitchen?  " }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await sttPost(makeAudioRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      text: "Where is the kitchen?",
      provider: "groq",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([429, 500])(
    "falls back to local whisper when Groq returns %i",
    async (status) => {
      vi.stubEnv("GROQ_API_KEY", "test-groq-key");
      vi.stubEnv("VOICE_ENGINE_URL", "http://voice-engine:8001");
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith("https://api.groq.com/")) {
          return new Response(JSON.stringify({ error: { message: "nope" } }), {
            status,
            headers: { "Content-Type": "application/json" },
          });
        }
        expect(String(input)).toBe("http://voice-engine:8001/stt");
        return new Response(JSON.stringify({ text: "Local transcript" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });
      vi.stubGlobal("fetch", fetchMock);

      const response = await sttPost(makeAudioRequest());
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        text: "Local transcript",
        provider: "whisper-local",
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
        "https://api.groq.com/openai/v1/audio/transcriptions",
      );
      expect(String(fetchMock.mock.calls[1]?.[0])).toBe("http://voice-engine:8001/stt");
    },
  );
});
