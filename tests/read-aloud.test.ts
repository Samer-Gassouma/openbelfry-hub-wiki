import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { POST as ttsPost } from "@/app/api/voice/tts/route";
import { buildReadAloudChunks } from "@/lib/readAloud";

const BASE = "http://localhost:3000";

function makeJsonRequest(path: string, body: unknown): NextRequest {
  return new NextRequest(new URL(path, BASE), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("buildReadAloudChunks", () => {
  it("starts with the article title and splits paragraphs in order", () => {
    const chunks = buildReadAloudChunks(
      "Visiting the Valley",
      "Welcome to the valley.\n\nEnjoy your stay.",
    );

    expect(chunks[0]).toEqual({
      index: 0,
      heading: null,
      text: "Visiting the Valley",
    });
    expect(chunks.map((chunk) => chunk.index)).toEqual([0, 1, 2]);
    expect(chunks[1]?.text).toBe("Welcome to the valley.");
    expect(chunks[2]?.text).toBe("Enjoy your stay.");
  });

  it("strips markdown syntax while preserving headings and link labels", () => {
    const markdown = [
      "## Visiting tips",
      "",
      "Bring **warm layers** and *sturdy shoes*.",
      "",
      "### Meals",
      "Lunch is served at [the Commons Kitchen](/wiki/kitchen).",
      "",
      "![Guide portrait](/avatar/guide.jpg)",
      "",
      "```ts",
      "const hidden = true;",
      "```",
    ].join("\n");

    const chunks = buildReadAloudChunks("Field Guide", markdown);
    const allText = chunks.map((chunk) => chunk.text).join(" ");

    expect(allText).toContain("Visiting tips");
    expect(allText).toContain("Bring warm layers and sturdy shoes.");
    expect(allText).toContain("the Commons Kitchen");
    expect(allText).not.toContain("/wiki/kitchen");
    expect(allText).not.toContain("Guide portrait");
    expect(allText).not.toContain("/avatar/guide.jpg");
    expect(allText).not.toContain("const hidden");
    expect(allText).not.toMatch(/[*_`#\[\]()]/);

    const tips = chunks.find((chunk) => chunk.text.includes("warm layers"));
    expect(tips?.heading).toBe("Visiting tips");
    const meals = chunks.find((chunk) => chunk.text.includes("Commons Kitchen"));
    expect(meals?.heading).toBe("Meals");
  });

  it("cleans lists, blockquotes, and tables", () => {
    const markdown = [
      "- First **item**",
      "- Second item",
      "",
      "> A quiet rule",
      "",
      "| Name | Detail |",
      "| --- | --- |",
      "| Kitchen | Open daily |",
    ].join("\n");

    const chunks = buildReadAloudChunks("House Notes", markdown);
    const allText = chunks.map((chunk) => chunk.text).join(" ");

    expect(allText).toContain("First item Second item");
    expect(allText).toContain("A quiet rule");
    expect(allText).toContain("Name, Detail.");
    expect(allText).toContain("Kitchen, Open daily.");
    expect(allText).not.toContain("|");
    expect(allText).not.toContain("---");
    expect(allText).not.toMatch(/[*_`#]/);
  });

  it("splits long paragraphs on sentence boundaries within maxChars", () => {
    const sentences = [
      "The commons kitchen opens early every morning for shared breakfast.",
      "Volunteers prepare coffee, bread, and fresh fruit before the first session.",
      "Everyone is welcome to help set the tables and wash up afterwards.",
      "Quiet hours begin in the afternoon so people can rest or read.",
    ];
    const paragraph = sentences.join(" ");
    const chunks = buildReadAloudChunks("Daily Rhythm", paragraph, 130);
    const bodyChunks = chunks.slice(1);

    expect(bodyChunks.length).toBeGreaterThan(1);
    for (const chunk of bodyChunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(130);
      expect(chunk.text.endsWith(".")).toBe(true);
      expect(chunk.text.trim().length).toBeGreaterThan(0);
    }
    expect(bodyChunks.map((chunk) => chunk.text).join(" ")).toBe(paragraph);
  });

  it("hard-cuts unbroken text and keeps default chunks within 320 chars", () => {
    const unbroken = buildReadAloudChunks("Title", "a".repeat(50), 20);
    expect(unbroken.slice(1).map((chunk) => chunk.text.length)).toEqual([
      20, 20, 10,
    ]);
    for (const chunk of unbroken) {
      expect(chunk.text.trim().length).toBeGreaterThan(0);
    }

    const longParagraph = "This is a sentence with enough words to fill space. ".repeat(
      12,
    );
    const chunks = buildReadAloudChunks("Long Read", longParagraph);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(320);
    }
    expect(
      chunks
        .slice(1)
        .map((chunk) => chunk.text)
        .join(" "),
    ).toBe(longParagraph.trim());
  });

  it("handles empty, markdown-only, and short content without empty chunks", () => {
    expect(buildReadAloudChunks("", "")).toEqual([]);
    expect(buildReadAloudChunks("   ", "   \n\n  ")).toEqual([]);
    expect(buildReadAloudChunks("", "```js\nhidden();\n```")).toEqual([]);

    expect(buildReadAloudChunks("Just a title", "")).toEqual([
      { index: 0, heading: null, text: "Just a title" },
    ]);
    expect(buildReadAloudChunks("", "Short body.")).toEqual([
      { index: 0, heading: null, text: "Short body." },
    ]);

    const chunks = buildReadAloudChunks("**Bold** *Title*", "Body text.");
    expect(chunks[0]?.text).toBe("Bold Title");
    for (const chunk of chunks) {
      expect(chunk.text.trim().length).toBeGreaterThan(0);
    }
    expect(chunks.map((chunk) => chunk.index)).toEqual(
      chunks.map((_, index) => index),
    );
  });
});

describe("POST /api/voice/tts pitch forwarding", () => {
  it("rounds and forwards non-zero pitch semitones to the voice engine", async () => {
    vi.stubEnv("VOICE_ENGINE_URL", "http://voice-engine:8001");
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]), {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await ttsPost(
      makeJsonRequest("/api/voice/tts", { text: "Hello", pitch: 2.34 }),
    );
    expect(response.status).toBe(200);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body).toEqual({ text: "Hello", pitch: 2.3 });
  });

  it("clamps pitch to [-6, 6] and omits zero or non-numeric pitch", async () => {
    vi.stubEnv("VOICE_ENGINE_URL", "http://voice-engine:8001");
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]), {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await ttsPost(
      makeJsonRequest("/api/voice/tts", { text: "High", pitch: 12 }),
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      text: "High",
      pitch: 6,
    });

    await ttsPost(
      makeJsonRequest("/api/voice/tts", { text: "Low", pitch: -12 }),
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      text: "Low",
      pitch: -6,
    });

    await ttsPost(
      makeJsonRequest("/api/voice/tts", { text: "Zero", pitch: 0 }),
    );
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual({
      text: "Zero",
    });

    await ttsPost(
      makeJsonRequest("/api/voice/tts", { text: "String", pitch: "3" }),
    );
    expect(JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body))).toEqual({
      text: "String",
    });
  });
});
