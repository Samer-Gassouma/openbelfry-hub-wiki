import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import Database from "better-sqlite3";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as mediaAnalyzePost } from "@/app/api/media/analyze/route";
import { POST as wikiRelatedPost } from "@/app/api/wiki/related/route";
import { GET as wikiListGet } from "@/app/api/wiki/route";
import { GET as wikiGet } from "@/app/api/wiki/[slug]/route";
import { closeDb, createWikiPage, getDb, getWikiPageBySlug } from "@/lib/db";
import { createDemoSession } from "@/lib/demo-data";
import { SESSION_COOKIE_NAME, sealSession } from "@/lib/session";

const BASE = "http://localhost:3000";
const SECRET = "backend-test-secret-0123456789abcdef0123456789abcdef";

function makeRequest(
  pathname: string,
  init: ConstructorParameters<typeof NextRequest>[1] = {},
): NextRequest {
  return new NextRequest(new URL(pathname, BASE), init);
}

async function editorCookie(): Promise<string> {
  const token = sealSession({
    ...createDemoSession("valleyofthecommons.com"),
    hubRole: "editor",
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DOMAIN", "valleyofthecommons.com");
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");
  vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
  vi.stubEnv("GEMINI_API_KEY", "");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-test-"));
  vi.stubEnv("DATA_DIR", dir);
  closeDb();
});

afterEach(() => {
  closeDb();
  const dir = process.env.DATA_DIR;
  if (dir && dir.includes("hub-wiki-test-")) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Pass 1 database model", () => {
  it("adds new columns idempotently to an existing database and seeds examples", () => {
    const dir = process.env.DATA_DIR!;
    const legacy = new Database(path.join(dir, "wiki.db"));
    legacy.exec(`
      CREATE TABLE wiki_pages (
        id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '', markdown_body TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'published',
        room_id TEXT, location_mode TEXT NOT NULL DEFAULT 'indoor',
        lat REAL, lng REAL, altitude REAL, heading REAL,
        pin_x REAL NOT NULL DEFAULT 0, pin_y REAL NOT NULL DEFAULT 0, pin_z REAL NOT NULL DEFAULT 0,
        required_role TEXT NOT NULL DEFAULT 'viewer', steward_contact TEXT NOT NULL DEFAULT '',
        rules_json TEXT NOT NULL DEFAULT '[]', media_json TEXT NOT NULL DEFAULT '[]',
        highlights_json TEXT NOT NULL DEFAULT '[]', author_pubkey TEXT NOT NULL DEFAULT '',
        author_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO wiki_pages (id, slug, title, category, created_at, updated_at)
      VALUES ('legacy', 'legacy-page', 'Legacy Page', 'guide', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
    legacy.close();

    // Initialize twice to confirm migrations are idempotent.
    getDb();
    closeDb();
    getDb();

    const columns = (
      getDb().prepare("PRAGMA table_info(wiki_pages)").all() as Array<{ name: string }>
    ).map((row) => row.name);
    for (const column of [
      "entry_type",
      "parent_slug",
      "related_slugs",
      "video_url",
      "audio_url",
      "video_highlights",
    ]) {
      expect(columns).toContain(column);
    }

    const legacyPage = getWikiPageBySlug("legacy-page");
    expect(legacyPage?.entryType).toBe("wiki");
    expect(legacyPage?.relatedSlugs).toEqual([]);

    const post = getWikiPageBySlug("valley-of-the-commons-2027");
    expect(post).toMatchObject({
      entryType: "wiki",
      parentSlug: null,
      category: "2027-edition",
      roomId: "commons-hub",
      relatedSlugs: ["commons-hub-and-hoellental", "2026-edition-archive"],
      requiredRole: "viewer",
      videoUrl: null,
      audioUrl: null,
    });

    // Re-running initialization does not duplicate seeded entries.
    closeDb();
    getDb();
    const count = (
      getDb().prepare("SELECT COUNT(*) AS count FROM wiki_pages WHERE slug = ?").get(
        "valley-of-the-commons-2027",
      ) as { count: number }
    ).count;
    expect(count).toBe(1);
  });

  it("filters by type/parent, returns threadCount, threads, and related pages", async () => {
    createWikiPage({
      slug: "commons-hub-field-notes",
      title: "Commons Hub Field Notes",
      category: "venue-location",
      roomId: "commons-hub",
      entryType: "wiki",
      relatedSlugs: ["commons-hub-fablab-notes"],
      markdownBody: "Notes from Commons Hub.",
    });
    createWikiPage({
      slug: "commons-hub-fablab-notes",
      title: "Fablab Notes",
      category: "venue-location",
      roomId: "fablab",
      entryType: "thread",
      parentSlug: "commons-hub-field-notes",
      markdownBody: "Notes from the fablab.",
    });
    createWikiPage({
      slug: "commons-hub-atelier-notes",
      title: "Atelier Notes",
      category: "venue-location",
      roomId: "atelier",
      entryType: "thread",
      parentSlug: "commons-hub-field-notes",
      markdownBody: "Notes from the atelier.",
    });

    const listResponse = await wikiListGet(makeRequest("/api/wiki?type=thread"));
    const listBody = await listResponse.json();
    expect(listResponse.status).toBe(200);
    expect(listBody.pages).toHaveLength(2);
    const threadSlugs = listBody.pages.map((page: { slug: string }) => page.slug);
    expect(threadSlugs).toContain("commons-hub-fablab-notes");
    expect(threadSlugs).toContain("commons-hub-atelier-notes");
    expect(listBody.pages[0].threadCount).toBe(0);

    const parentsResponse = await wikiListGet(makeRequest("/api/wiki?type=wiki"));
    const parentsBody = await parentsResponse.json();
    expect(
      parentsBody.pages.every((page: { entryType: string }) => page.entryType !== "thread"),
    ).toBe(true);
    const parent = parentsBody.pages.find(
      (page: { slug: string }) => page.slug === "commons-hub-field-notes",
    );
    expect(parent.threadCount).toBe(2);

    const detailResponse = await wikiGet(
      makeRequest("/api/wiki/commons-hub-field-notes"),
      { params: Promise.resolve({ slug: "commons-hub-field-notes" }) },
    );
    const detail = await detailResponse.json();
    expect(detailResponse.status).toBe(200);
    expect(detail.threads).toHaveLength(2);
    expect(detail.threads.map((thread: { slug: string }) => thread.slug)).toContain(
      "commons-hub-fablab-notes",
    );
    expect(detail.parentPage).toBeNull();
    expect(detail.relatedPages).toContainEqual(
      expect.objectContaining({
        slug: "commons-hub-fablab-notes",
        entryType: "thread",
      }),
    );

    const threadResponse = await wikiGet(
      makeRequest("/api/wiki/commons-hub-fablab-notes"),
      { params: Promise.resolve({ slug: "commons-hub-fablab-notes" }) },
    );
    const threadDetail = await threadResponse.json();
    expect(threadDetail.parentPage).toMatchObject({
      slug: "commons-hub-field-notes",
      entryType: "wiki",
    });
  });

  it("suggests top-level related pages with a SQLite fallback when Qdrant is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("qdrant offline");
      }),
    );

    const response = await wikiRelatedPost(
      makeRequest("/api/wiki/related", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: await editorCookie(),
        },
        body: JSON.stringify({
          title: "Nine weeks and nine worlds of the 2027 edition",
          summary: "Second Edition at Commons Hub, Austria from 4 July to 5 September 2027",
          content:
            "Commoning, Distributed Computing & Convivial Technologies, AI: Promise & Peril, Prologue to Protopia, Intersect, The Happening, Privacy & Autonomy, More-than-Human, Mutualism & Solidarity Economies.",
        }),
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.source).toBe("sqlite-fallback");
    expect(body.matches.length).toBeGreaterThan(0);
    expect(
      body.matches.every((match: { entryType: string }) => match.entryType !== "thread"),
    ).toBe(true);
    expect(body.matches.map((match: { slug: string }) => match.slug)).toContain(
      "valley-of-the-commons-2027",
    );
    expect(["thread", "link", "new"]).toContain(body.suggestedAction);
  });

  it("analyzes uploaded media in fallback mode and returns related matches", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("qdrant offline");
      }),
    );
    const cookie = await editorCookie();
    const form = new FormData();
    form.append(
      "file",
      new File([new Uint8Array([1, 2, 3, 4])], "commons-hub-walkthrough.mp3", {
        type: "audio/mpeg",
      }),
    );
    form.append("entryType", "thread");
    form.append("parentSlug", "valley-of-the-commons-2027");

    const response = await mediaAnalyzePost(
      makeRequest("/api/media/analyze", {
        method: "POST",
        headers: { cookie },
        body: form,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      mode: "audio",
      aiMode: "fallback",
      suggestedAction: expect.any(String),
    });
    expect(body.mediaUrl).toMatch(/^\/api\/uploads\/media-.+\.mp3$/);
    expect(body.audioUrl).toBe(body.mediaUrl);
    expect(body.videoUrl).toBeNull();
    expect(body.notice).toContain("GEMINI_API_KEY");
    expect(body.draft.entry_type_suggestion).toBe("thread");
    expect(body.draft.video_highlights).toEqual([]);
    const saved = path.join(process.env.DATA_DIR!, "uploads", path.basename(body.mediaUrl));
    expect(fs.existsSync(saved)).toBe(true);
  });
});
