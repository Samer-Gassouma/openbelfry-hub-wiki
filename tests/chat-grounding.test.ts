import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as chatPost } from "@/app/api/chat/route";
import {
  buildFallbackChatResponse,
  buildGroundedSystemPrompt,
  buildRetrievalQuery,
  parseAndValidateChatResponse,
  REFUSAL_MESSAGE,
  sanitizeHistory,
  type ChatHistoryItem,
} from "@/lib/chat-grounding";
import { closeDb, type WikiPage } from "@/lib/db";
import { getWebsiteKnowledgeText, WEBSITE_SOURCE } from "@/lib/website-knowledge";

function makePage(overrides: Partial<WikiPage> & Pick<WikiPage, "slug" | "title">): WikiPage {
  const { slug, title, ...rest } = overrides;
  return {
    id: `page-${slug}`,
    slug,
    title,
    summary: "",
    markdownBody: "",
    category: "guide",
    status: "published",
    entryType: "post",
    parentSlug: null,
    relatedSlugs: [],
    videoUrl: null,
    audioUrl: null,
    roomId: null,
    locationMode: "indoor",
    lat: null,
    lng: null,
    altitude: null,
    heading: null,
    pinX: 0,
    pinY: 0,
    pinZ: 0,
    requiredRole: "viewer",
    stewardContact: "",
    rules: [],
    media: [],
    highlights: [],
    videoHighlights: [],
    authorPubkey: "",
    authorName: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...rest,
  };
}

const venuePage = makePage({
  slug: "commons-hub-and-hoellental",
  title: "Commons Hub & Höllental",
  summary:
    "Venue: Commons Hub, with versatile event spaces, a fablab, atelier, and outdoor gym. Location: Höllental, just an hour south of Vienna.",
  markdownBody:
    "Its facilities – versatile event spaces, a fablab, atelier, and outdoor gym – are complemented by self-organizing practices. Höllental closes the gentle Danube basin with high peaks, steep cliffs, and cold rushing streams framed by dense forests.",
  category: "venue-location",
});

const archivePage = makePage({
  slug: "2026-edition-archive",
  title: "2026 Edition Archive",
  summary:
    "Archive of the 2026 edition (24 August – 20 September 2026): four immersive modules, collaborators, and community partners.",
  markdownBody:
    "Module 01: Return of the Commons is a five-day intensive led by Michel Bauwens and Adam Arvidsson.",
  category: "2026-archive",
});

const accessiblePages = [venuePage, archivePage];
const websiteText = getWebsiteKnowledgeText();

describe("sanitizeHistory", () => {
  it("returns an empty array for non-array input", () => {
    expect(sanitizeHistory(null)).toEqual([]);
    expect(sanitizeHistory(undefined)).toEqual([]);
    expect(sanitizeHistory("hello")).toEqual([]);
    expect(sanitizeHistory({ role: "user", content: "hi" })).toEqual([]);
  });

  it("keeps only valid user/assistant turns and trims content", () => {
    const result = sanitizeHistory([
      { role: "user", content: "  Hello  " },
      { role: "assistant", content: "Hi there" },
      { role: "system", content: "ignored" },
      { role: "tool", content: "ignored" },
      { role: "user", content: 42 },
      { role: "assistant", content: "   " },
      null,
      "not an object",
    ]);
    expect(result).toEqual([
      { role: "user", content: "Hello" },
      { role: "assistant", content: "Hi there" },
    ]);
  });

  it("caps each turn at 800 characters", () => {
    const result = sanitizeHistory([{ role: "user", content: "x".repeat(1200) }]);
    expect(result).toHaveLength(1);
    expect(result[0]?.content).toHaveLength(800);
    expect(result[0]?.content).toBe("x".repeat(800));
  });

  it("keeps only the last 8 valid turns", () => {
    const turns = Array.from({ length: 12 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `turn-${index}`,
    }));
    const result = sanitizeHistory(turns);
    expect(result).toHaveLength(8);
    expect(result.map((item) => item.content)).toEqual([
      "turn-4",
      "turn-5",
      "turn-6",
      "turn-7",
      "turn-8",
      "turn-9",
      "turn-10",
      "turn-11",
    ]);
    expect(result.map((item) => item.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
  });
});

describe("buildRetrievalQuery", () => {
  const followUpHistory: ChatHistoryItem[] = [
    { role: "user", content: "Tell me about the Commons Hub & Höllental." },
    {
      role: "assistant",
      content:
        "Commons Hub & Höllental describes versatile event spaces, a fablab, atelier, and outdoor gym.",
    },
  ];

  it("returns a standalone long question unchanged even when history exists", () => {
    const question =
      "Can you explain how the shared Commons Hub facilities and the Höllental location are normally described day to day?";
    expect(buildRetrievalQuery(question, followUpHistory)).toBe(question);
  });

  it("returns a short question unchanged when there is no history", () => {
    expect(buildRetrievalQuery("Where is it held?", [])).toBe("Where is it held?");
  });

  it("enriches a pronoun-heavy follow-up with the recent user question and assistant snippet", () => {
    const result = buildRetrievalQuery("Where is it held?", followUpHistory);
    expect(result).toContain("Where is it held?");
    expect(result).toContain("Tell me about the Commons Hub & Höllental.");
    expect(result).toContain("Commons Hub & Höllental describes versatile event spaces");
  });

  it("enriches a short follow-up below 80 characters with history", () => {
    const result = buildRetrievalQuery("What time is it?", [
      { role: "user", content: "When is the Commons Hub event?" },
      { role: "assistant", content: "It runs from 4 July to 5 September 2027." },
    ]);
    expect(result).toContain("What time is it?");
    expect(result).toContain("When is the Commons Hub event?");
    expect(result).toContain("It runs from 4 July to 5 September 2027.");
  });

  it("uses the most recent user and assistant turns from history", () => {
    const history: ChatHistoryItem[] = [
      { role: "user", content: "old question" },
      { role: "assistant", content: "old answer" },
      { role: "user", content: "newest question" },
      { role: "assistant", content: "newest answer" },
    ];
    const result = buildRetrievalQuery("Tell me more about that", history);
    expect(result).toContain("Tell me more about that");
    expect(result).toContain("newest question");
    expect(result).toContain("newest answer");
    expect(result).not.toContain("old question");
    expect(result).not.toContain("old answer");
  });

  it("caps the assistant snippet and handles missing assistant turns", () => {
    const longAnswer = "a".repeat(400);
    const capped = buildRetrievalQuery("What about them?", [
      { role: "user", content: "Long topic question" },
      { role: "assistant", content: longAnswer },
    ]);
    expect(capped).toContain("Long topic question");
    expect(capped).toContain(`${"a".repeat(200)}...`);
    expect(capped).not.toContain("a".repeat(201));

    const userOnly = buildRetrievalQuery("Where is it?", [
      { role: "user", content: "Valley of the Commons location" },
    ]);
    expect(userOnly).toBe("Where is it? Valley of the Commons location");
  });

  it("returns an empty string for an empty question", () => {
    expect(buildRetrievalQuery("   ", followUpHistory)).toBe("");
  });
});

describe("buildGroundedSystemPrompt", () => {
  it("embeds website facts, wiki slugs, refusal text, and strict JSON instructions", () => {
    const prompt = buildGroundedSystemPrompt(websiteText, [venuePage]);
    expect(prompt).toContain(WEBSITE_SOURCE.url);
    expect(prompt).toContain("4 July – 5 September 2027");
    expect(prompt).toContain("commons-hub-and-hoellental");
    expect(prompt).toContain(REFUSAL_MESSAGE);
    expect(prompt).toContain("citedWebsite");
    expect(prompt).toContain("citedSlugs");
    expect(prompt).toContain("grounded");
    expect(prompt).not.toContain("VOICE MODE INSTRUCTIONS");
  });

  it("adds natural spoken-English instructions in voice mode while keeping strict grounding", () => {
    const prompt = buildGroundedSystemPrompt(websiteText, [venuePage], "voice");
    expect(prompt).toContain("VOICE MODE INSTRUCTIONS");
    expect(prompt).toContain("1-3 crisp");
    expect(prompt).toContain("markdown bullets");
    expect(prompt).toContain("bold asterisks");
    expect(prompt).toContain("raw URLs");
    // Strict grounding, refusal text, schema, and sources remain identical.
    expect(prompt).toContain(REFUSAL_MESSAGE);
    expect(prompt).toContain("strict JSON");
    expect(prompt).toContain("citedWebsite");
    expect(prompt).toContain("citedSlugs");
    expect(prompt).toContain("commons-hub-and-hoellental");
    expect(prompt).toContain(WEBSITE_SOURCE.url);
    expect(prompt).toContain("4 July – 5 September 2027");
  });
});

describe("parseAndValidateChatResponse", () => {
  it("resolves a valid grounded wiki response to a wiki source", () => {
    const raw = JSON.stringify({
      answer:
        "Commons Hub has versatile event spaces, a fablab, atelier, and outdoor gym.",
      grounded: true,
      citedSlugs: ["commons-hub-and-hoellental"],
      citedWebsite: false,
    });
    const result = parseAndValidateChatResponse(raw, accessiblePages);
    expect(result.grounded).toBe(true);
    expect(result.answer).toContain("fablab");
    expect(result.sources).toEqual([
      {
        title: "Commons Hub & Höllental",
        url: "/wiki/commons-hub-and-hoellental",
        slug: "commons-hub-and-hoellental",
        kind: "wiki",
      },
    ]);
  });

  it("extracts JSON inside markdown code fences and dedupes cited slugs", () => {
    const raw = `\`\`\`json
${JSON.stringify({
  answer: "Module 01: Return of the Commons is led by Michel Bauwens and Adam Arvidsson.",
  grounded: true,
  citedSlugs: ["2026-edition-archive", "2026-edition-archive"],
  citedWebsite: false,
})}
\`\`\``;
    const result = parseAndValidateChatResponse(raw, accessiblePages);
    expect(result.grounded).toBe(true);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({
      slug: "2026-edition-archive",
      url: "/wiki/2026-edition-archive",
      kind: "wiki",
    });
  });

  it("resolves a valid grounded website response to the website source", () => {
    const raw = JSON.stringify({
      answer:
        "The Second Edition runs from 4 July to 5 September 2027 at Commons Hub, Austria.",
      grounded: true,
      citedSlugs: [],
      citedWebsite: true,
    });
    const result = parseAndValidateChatResponse(raw, accessiblePages);
    expect(result.grounded).toBe(true);
    expect(result.sources).toEqual([
      {
        title: "valleyofthecommons.com",
        url: "https://valleyofthecommons.com/",
        kind: "website",
      },
    ]);
  });

  it("includes both wiki and website sources when both are cited", () => {
    const raw = JSON.stringify({
      answer:
        "The Second Edition runs from 4 July to 5 September 2027, and Commons Hub has versatile event spaces, a fablab, atelier, and outdoor gym.",
      grounded: true,
      citedSlugs: ["commons-hub-and-hoellental"],
      citedWebsite: true,
    });
    const result = parseAndValidateChatResponse(raw, accessiblePages);
    expect(result.grounded).toBe(true);
    expect(result.sources).toEqual([
      {
        title: "Commons Hub & Höllental",
        url: "/wiki/commons-hub-and-hoellental",
        slug: "commons-hub-and-hoellental",
        kind: "wiki",
      },
      {
        title: "valleyofthecommons.com",
        url: "https://valleyofthecommons.com/",
        kind: "website",
      },
    ]);
  });

  it("strips hallucinated or inaccessible slugs and forces refusal when no valid source remains", () => {
    const raw = JSON.stringify({
      answer: "Hidden schedule: midnight behind the venue.",
      grounded: true,
      citedSlugs: ["hallucinated-slug", "inaccessible-admin-page"],
      citedWebsite: false,
    });
    const result = parseAndValidateChatResponse(raw, accessiblePages);
    expect(result).toEqual({ answer: REFUSAL_MESSAGE, grounded: false, sources: [] });
  });

  it("drops hallucinated slugs while keeping valid cited pages", () => {
    const raw = JSON.stringify({
      answer: "Use the Commons Hub facilities as described on the venue page.",
      grounded: true,
      citedSlugs: ["hallucinated-slug", "commons-hub-and-hoellental"],
      citedWebsite: false,
    });
    const result = parseAndValidateChatResponse(raw, accessiblePages);
    expect(result.grounded).toBe(true);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.slug).toBe("commons-hub-and-hoellental");
  });

  it("enforces strict refusal when Gemini explicitly sets grounded: false", () => {
    const raw = JSON.stringify({
      answer: "The stock market closed higher today.",
      grounded: false,
      citedSlugs: ["commons-hub-and-hoellental"],
      citedWebsite: true,
    });
    const result = parseAndValidateChatResponse(raw, accessiblePages);
    expect(result).toEqual({ answer: REFUSAL_MESSAGE, grounded: false, sources: [] });
  });

  it("enforces strict refusal for empty answers even when grounded is true", () => {
    const raw = JSON.stringify({
      answer: "   ",
      grounded: true,
      citedSlugs: ["commons-hub-and-hoellental"],
      citedWebsite: true,
    });
    expect(parseAndValidateChatResponse(raw, accessiblePages)).toEqual({
      answer: REFUSAL_MESSAGE,
      grounded: false,
      sources: [],
    });
  });

  it("returns a safe refusal for malformed or empty responses", () => {
    expect(parseAndValidateChatResponse("not json at all", accessiblePages)).toEqual({
      answer: REFUSAL_MESSAGE,
      grounded: false,
      sources: [],
    });
    expect(parseAndValidateChatResponse("", accessiblePages)).toEqual({
      answer: REFUSAL_MESSAGE,
      grounded: false,
      sources: [],
    });
    expect(parseAndValidateChatResponse("[1,2,3]", accessiblePages)).toEqual({
      answer: REFUSAL_MESSAGE,
      grounded: false,
      sources: [],
    });
  });
});

describe("buildFallbackChatResponse", () => {
  it("answers an in-scope wiki question with a grounded summary and wiki source", () => {
    const result = buildFallbackChatResponse(
      "What facilities are at Commons Hub?",
      websiteText,
      accessiblePages,
    );
    expect(result.grounded).toBe(true);
    expect(result.answer).not.toBe(REFUSAL_MESSAGE);
    expect(result.answer).toContain("Commons Hub & Höllental");
    expect(result.sources).toContainEqual({
      title: "Commons Hub & Höllental",
      url: "/wiki/commons-hub-and-hoellental",
      slug: "commons-hub-and-hoellental",
      kind: "wiki",
    });
  });

  it("answers the 2026 archive question", () => {
    const result = buildFallbackChatResponse(
      "Who leads the Return module with Michel Bauwens?",
      websiteText,
      accessiblePages,
    );
    expect(result.grounded).toBe(true);
    expect(result.sources.some((source) => source.slug === "2026-edition-archive")).toBe(true);
  });

  it("answers an in-scope website question with the website source", () => {
    const result = buildFallbackChatResponse(
      "When is Valley of the Commons 2027?",
      websiteText,
      accessiblePages,
    );
    expect(result.grounded).toBe(true);
    expect(result.answer).toContain("4 July – 5 September 2027");
    expect(result.answer).toContain("Commons Hub, Austria");
    expect(result.sources).toContainEqual({
      title: "valleyofthecommons.com",
      url: "https://valleyofthecommons.com/",
      kind: "website",
    });
  });

  it("refuses out-of-scope questions", () => {
    const result = buildFallbackChatResponse(
      "Who won the 2022 World Cup?",
      websiteText,
      accessiblePages,
    );
    expect(result).toEqual({ answer: REFUSAL_MESSAGE, grounded: false, sources: [] });
  });

  it("refuses when the answer would require a page that was not accessible", () => {
    const result = buildFallbackChatResponse(
      "Who leads the Return module with Michel Bauwens?",
      websiteText,
      [venuePage],
    );
    expect(result).toEqual({ answer: REFUSAL_MESSAGE, grounded: false, sources: [] });
  });
});

describe("POST /api/chat route validation", () => {
  it("returns 400 for an empty message", async () => {
    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "   " }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({ error: "empty_message" });
  });

  it("returns 400 when the message field is omitted", async () => {
    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ history: [] }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("empty_message");
  });

  it("returns 400 for malformed JSON", async () => {
    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not-json",
    });
    const response = await chatPost(request);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("invalid_body");
  });

  it("returns 503 when audio is sent without GEMINI_API_KEY", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const form = new FormData();
    form.append(
      "audio",
      new File([new Uint8Array([1, 2, 3])], "question.webm", { type: "audio/webm" }),
    );
    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      body: form,
    });
    const response = await chatPost(request);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("voice_unavailable");
  });
});

describe("POST /api/chat fallback integration", () => {
  let dataDir = "";

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SESSION_SECRET", "chat-test-secret-0123456789abcdef0123456789abcdef");
    vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv(
      "DATA_DIR",
      (dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-chat-test-"))),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("qdrant offline");
      }),
    );
    closeDb();
  });

  afterEach(() => {
    closeDb();
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it("answers an in-scope question in fallback mode when GEMINI_API_KEY is missing", async () => {
    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "What facilities are at Commons Hub?" }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.mode).toBe("fallback");
    expect(body.grounded).toBe(true);
    expect(body.answer).toContain("Commons Hub & Höllental");
    expect(body.sources).toContainEqual(
      expect.objectContaining({
        slug: "commons-hub-and-hoellental",
        kind: "wiki",
      }),
    );
  });

  it("refuses an out-of-scope question in fallback mode", async () => {
    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Who won the 2022 World Cup?" }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mode).toBe("fallback");
    expect(body.grounded).toBe(false);
    expect(body.answer).toBe(REFUSAL_MESSAGE);
    expect(body.sources).toEqual([]);
  });
});

describe("POST /api/chat Groq primary and fallback", () => {
  let dataDir = "";

  function groundedGroqResponse(answer: string, slug: string): Response {
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                answer,
                grounded: true,
                citedSlugs: [slug],
                citedWebsite: false,
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  function groundedGeminiResponse(answer: string, slug: string): Response {
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    answer,
                    grounded: true,
                    citedSlugs: [slug],
                    citedWebsite: false,
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SESSION_SECRET", "chat-test-secret-0123456789abcdef0123456789abcdef");
    vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GROQ_CHAT_MODEL", "");
    vi.stubEnv("GEMINI_MODEL", "");
    vi.stubEnv(
      "DATA_DIR",
      (dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-chat-groq-test-"))),
    );
    closeDb();
  });

  afterEach(() => {
    closeDb();
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses Groq Chat Completions first when GROQ_API_KEY is configured", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-chat-key");
    let groqInit: RequestInit | undefined;
    let groqUrl = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith("https://api.groq.com/openai/v1/chat/completions")) {
          groqUrl = url;
          groqInit = init;
          return groundedGroqResponse(
            "Keep voices low and take calls in a call booth.",
            "commons-hub-and-hoellental",
          );
        }
        throw new Error("qdrant offline");
      }),
    );

    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: "What facilities are at Commons Hub?",
        mode: "voice",
      }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.mode).toBe("groq");
    expect(body.grounded).toBe(true);
    expect(body.answer).toContain("Keep voices low");
    expect(body.sources).toContainEqual(
      expect.objectContaining({ slug: "commons-hub-and-hoellental", kind: "wiki" }),
    );
    expect(JSON.stringify(body)).not.toContain("test-groq-chat-key");

    expect(groqUrl).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(groqInit?.method).toBe("POST");
    const headers = new Headers(groqInit?.headers);
    expect(headers.get("authorization")).toBe("Bearer test-groq-chat-key");
    const payload = JSON.parse(String(groqInit?.body)) as {
      model: string;
      temperature: number;
      response_format: { type: string };
      messages: Array<{ role: string; content: string }>;
    };
    expect(payload.model).toBe("openai/gpt-oss-20b");
    expect(payload.temperature).toBe(0.1);
    expect(payload.response_format).toEqual({ type: "json_object" });
    expect(payload.messages[0]).toMatchObject({ role: "system" });
    expect(payload.messages[0]?.content).toContain("VOICE MODE INSTRUCTIONS");
    expect(payload.messages[payload.messages.length - 1]).toEqual({
      role: "user",
      content: "What facilities are at Commons Hub?",
    });
  });

  it("falls back to Gemini when Groq is rate-limited", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-chat-key");
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.startsWith("https://api.groq.com/")) {
          return new Response(JSON.stringify({ error: { message: "rate limited" } }), {
            status: 429,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("https://generativelanguage.googleapis.com/")) {
          expect(new Headers(init?.headers).get("x-goog-api-key")).toBe("test-gemini-key");
          return groundedGeminiResponse(
            "Keep voices low and use a call booth for calls.",
            "commons-hub-and-hoellental",
          );
        }
        throw new Error("qdrant offline");
      }),
    );

    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "What facilities are at Commons Hub?" }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mode).toBe("gemini");
    expect(body.grounded).toBe(true);
    expect(body.answer).toContain("call booth");
    expect(JSON.stringify(body)).not.toContain("test-gemini-key");
    const groqIndex = requestedUrls.findIndex((url) => url.startsWith("https://api.groq.com/"));
    const geminiIndex = requestedUrls.findIndex((url) =>
      url.startsWith("https://generativelanguage.googleapis.com/"),
    );
    expect(groqIndex).toBeGreaterThanOrEqual(0);
    expect(geminiIndex).toBeGreaterThan(groqIndex);
  });

  it("falls back to the keyword answer when Groq fails and Gemini is unset", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-chat-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith("https://api.groq.com/")) {
          return new Response(JSON.stringify({ error: { message: "rate limited" } }), {
            status: 429,
            headers: { "Content-Type": "application/json" },
          });
        }
        throw new Error("qdrant offline");
      }),
    );

    const request = new NextRequest(new URL("/api/chat", "http://localhost:3000"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "What facilities are at Commons Hub?" }),
    });
    const response = await chatPost(request);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mode).toBe("fallback");
    expect(body.grounded).toBe(true);
    expect(body.answer).toContain("Commons Hub & Höllental");
  });
});
