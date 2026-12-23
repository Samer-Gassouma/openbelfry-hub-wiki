import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as wikiListGet, POST as wikiPost } from "@/app/api/wiki/route";
import { closeDb, createWikiPage, getDb } from "@/lib/db";
import { listCategories } from "@/lib/curator";
import { createDemoSession } from "@/lib/demo-data";
import { SESSION_COOKIE_NAME, sealSession } from "@/lib/session";

const BASE = "http://localhost:3000";
const SECRET = "category-test-secret-0123456789abcdef0123456789abcdef";
const EMBEDDING_MODEL = "BAAI/bge-small-en-v1.5";
const VOICE_ENGINE_URL = "http://127.0.0.1:8001";

function editorCookie(): string {
  const token = sealSession({
    ...createDemoSession("valleyofthecommons.com"),
    hubRole: "editor",
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function makeRequest(
  pathname: string,
  init: ConstructorParameters<typeof NextRequest>[1] = {},
): NextRequest {
  return new NextRequest(new URL(pathname, BASE), init);
}

function makeJsonPost(pathname: string, body: unknown, cookie?: string): NextRequest {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(new URL(pathname, BASE), {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function offlineFetch(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    throw new Error(`offline fetch: ${String(input)}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mockClassify(
  spaceScores: Record<string, number>,
  categoryScores: Record<string, number>,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/classify")) {
      const body = JSON.parse(String(init?.body)) as {
        text: string;
        candidates: Array<{ id: string; label: string; description: string }>;
        top_k?: number;
      };
      const isCategories = body.candidates.some((candidate) =>
        candidate.id.startsWith("cat-"),
      );
      const scoreMap = isCategories ? categoryScores : spaceScores;
      const scores = body.candidates
        .map((candidate) => ({
          id: candidate.id,
          label: candidate.label,
          score: scoreMap[candidate.id] ?? 0,
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, body.top_k ?? 3);
      return jsonResponse({ model: EMBEDDING_MODEL, scores });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function pageRow(slug: string): {
  category: string;
  category_id: string | null;
  room_id: string | null;
} {
  return getDb()
    .prepare("SELECT category, category_id, room_id FROM wiki_pages WHERE slug = ?")
    .get(slug) as {
    category: string;
    category_id: string | null;
    room_id: string | null;
  };
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DOMAIN", "valleyofthecommons.com");
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");
  vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
  vi.stubEnv("VOICE_ENGINE_URL", VOICE_ENGINE_URL);
  vi.stubEnv("LOCAL_EMBEDDING_MODEL", EMBEDDING_MODEL);
  vi.stubEnv("OLLAMA_URL", "http://127.0.0.1:11434");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-catfeed-"));
  vi.stubEnv("DATA_DIR", dir);
  closeDb();
  offlineFetch();
});

afterEach(() => {
  closeDb();
  const dir = process.env.DATA_DIR;
  if (dir && dir.includes("hub-wiki-catfeed-")) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("POST /api/wiki category & space selection", () => {
  it("persists explicit author-chosen categoryId and roomId without overriding them", async () => {
    const fetchMock = offlineFetch();

    const response = await wikiPost(
      makeJsonPost(
        "/api/wiki",
        {
          title: "Espresso machine cleaning log",
          summary: "Daily cleaning routine for the coffee bar.",
          categoryId: "cat-updates",
          roomId: "commons-hub",
          markdownBody: "Backflush the group head and rinse the steam wand.",
          entryType: "post",
        },
        editorCookie(),
      ),
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as { page?: { slug?: string } };
    expect(body.page?.slug).toBe("espresso-machine-cleaning-log");

    const row = pageRow("espresso-machine-cleaning-log");
    expect(row.category_id).toBe("cat-updates");
    expect(row.room_id).toBe("commons-hub");
    // Legacy category string is derived from the chosen category's slug.
    expect(row.category).toBe("updates");

    const classifyCalls = fetchMock.mock.calls.filter((call) =>
      String(call[0]).endsWith("/classify"),
    );
    expect(classifyCalls).toHaveLength(0);
  });

  it("auto-classifies omitted categoryId and roomId and persists the assigned values", async () => {
    const fetchMock = mockClassify(
      { "commons-hub": 0.74, "hoellental": 0.57 },
      { "cat-updates": 0.67, "cat-2026-archive": 0.36 },
    );

    const response = await wikiPost(
      makeJsonPost(
        "/api/wiki",
        {
          title: "Weekly community dinner",
          summary: "Shared cooking meal in the kitchen every Friday evening.",
          markdownBody: "Bring a dish and cook together in the shared kitchen.",
          entryType: "post",
          autoClassify: true,
        },
        editorCookie(),
      ),
    );

    expect(response.status).toBe(201);
    const classifyCalls = fetchMock.mock.calls.filter((call) =>
      String(call[0]).endsWith("/classify"),
    );
    expect(classifyCalls).toHaveLength(2);

    const row = pageRow("weekly-community-dinner");
    expect(row.category_id).toBe("cat-updates");
    expect(row.room_id).toBe("commons-hub");
    expect(row.category).toBe("updates");
  });

  it("fills only the omitted field when the author chooses one side explicitly", async () => {
    mockClassify(
      { "commons-hub": 0.74, "hoellental": 0.57 },
      { "cat-updates": 0.67, "cat-2026-archive": 0.36 },
    );

    const response = await wikiPost(
      makeJsonPost(
        "/api/wiki",
        {
          title: "Garden solar pump notes",
          summary: "How the solar pump waters the garden beds.",
          categoryId: "cat-venue-location",
          markdownBody: "Solar panel, pump, and drip irrigation.",
          entryType: "post",
        },
        editorCookie(),
      ),
    );

    expect(response.status).toBe(201);
    const row = pageRow("garden-solar-pump-notes");
    // Explicit author category is preserved; only the omitted space is auto-filled.
    expect(row.category_id).toBe("cat-venue-location");
    expect(row.category).toBe("venue-location");
    expect(row.room_id).toBe("commons-hub");
  });
});

describe("GET /api/wiki category listing", () => {
  it("returns category posts ordered newest-first by created_at DESC", async () => {
    listCategories();
    const stamp = new Date("2026-01-01T00:00:00.000Z").toISOString();
    getDb()
      .prepare(
        `INSERT INTO categories
          (id, name, slug, description, space_id, color, icon, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
      )
      .run(
        "cat-test-listing",
        "Test Listing",
        "test-listing",
        "Category used by the listing test.",
        "#2563eb",
        "folder",
        stamp,
        stamp,
      );
    const create = (slug: string, title: string) => {
      createWikiPage({
        slug,
        title,
        category: "test-listing",
        categoryId: "cat-test-listing",
        roomId: "commons-hub",
        markdownBody: `${title} body`,
      });
    };
    create("oldest-post", "Oldest post");
    create("newest-post", "Newest post");
    create("middle-post", "Middle post");

    const db = getDb();
    const setStamp = (slug: string, iso: string) => {
      db.prepare("UPDATE wiki_pages SET created_at = ?, updated_at = ? WHERE slug = ?").run(
        iso,
        iso,
        slug,
      );
    };
    setStamp("oldest-post", "2026-01-01T00:00:00.000Z");
    setStamp("newest-post", "2026-03-01T00:00:00.000Z");
    setStamp("middle-post", "2026-02-01T00:00:00.000Z");

    for (const query of [
      "/api/wiki?categoryId=cat-test-listing",
      "/api/wiki?category_id=cat-test-listing",
      "/api/wiki?category=test-listing",
    ]) {
      const response = await wikiListGet(makeRequest(query));
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        pages: Array<{ slug: string }>;
      };
      expect(body.pages.map((page) => page.slug)).toEqual([
        "newest-post",
        "middle-post",
        "oldest-post",
      ]);
    }
  });
});
