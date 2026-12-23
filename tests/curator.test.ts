import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as categoriesGet } from "@/app/api/categories/route";
import { POST as classifyPost } from "@/app/api/curator/classify/route";
import { GET as logsGet } from "@/app/api/curator/logs/route";
import { POST as organizePost } from "@/app/api/curator/organize/route";
import { GET as statusGet } from "@/app/api/curator/status/route";
import {
  closeDb,
  createWikiPage,
  getDb,
  getWikiPageBySlug,
} from "@/lib/db";
import {
  classifyAndCuratePost,
  getCuratorStatus,
  listCategories,
  listCuratorLogs,
  organizeTaxonomy,
} from "@/lib/curator";
import { createDemoSession } from "@/lib/demo-data";
import { SESSION_COOKIE_NAME, sealSession } from "@/lib/session";

const BASE = "http://localhost:3000";
const SECRET = "curator-test-secret-0123456789abcdef0123456789abcdef";

type Role = "member" | "host" | "admin";

function cookieFor(role: Role): string {
  const base = createDemoSession("valleyofthecommons.com");
  const session =
    role === "host"
      ? { ...base, steward: true }
      : role === "admin"
        ? { ...base, email: "dev@belfry.local" }
        : base;
  return `${SESSION_COOKIE_NAME}=${sealSession(session)}`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const EMBEDDING_MODEL = "BAAI/bge-small-en-v1.5";
const VOICE_ENGINE_URL = "http://127.0.0.1:8001";

function classifyResponse(
  scores: Array<{ id: string; label?: string; score: number }>,
  model = EMBEDDING_MODEL,
): Response {
  return jsonResponse({
    model,
    scores: scores
      .map((entry) => ({ id: entry.id, label: entry.label ?? entry.id, score: entry.score }))
      .sort((a, b) => b.score - a.score),
    latency_ms: 12.5,
  });
}

function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    return handler(url, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function offlineFetch(): ReturnType<typeof vi.fn> {
  return mockFetch(async (url) => {
    throw new Error(`offline fetch: ${url}`);
  });
}

function makeRequest(
  pathname: string,
  init: ConstructorParameters<typeof NextRequest>[1] = {},
  cookie?: string,
): NextRequest {
  const headers = new Headers(init?.headers);
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(new URL(pathname, BASE), { ...init, headers });
}

function makeJsonPost(
  pathname: string,
  body: unknown,
  cookie?: string,
): NextRequest {
  return makeRequest(
    pathname,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    cookie,
  );
}

function columnNames(table: string): string[] {
  const rows = getDb().prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DOMAIN", "valleyofthecommons.com");
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-curator-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("OLLAMA_URL", "http://127.0.0.1:11434");
  vi.stubEnv("LOCAL_AGENT_MODEL", "qwen2.5:1.5b");
  vi.stubEnv("VOICE_ENGINE_URL", VOICE_ENGINE_URL);
  vi.stubEnv("LOCAL_EMBEDDING_MODEL", EMBEDDING_MODEL);
  closeDb();
  offlineFetch();
});

afterEach(() => {
  closeDb();
  const dir = process.env.DATA_DIR;
  if (dir && dir.includes("hub-wiki-curator-")) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("curator schema and seeding", () => {
  it("creates curator tables, migrates wiki_pages.category_id, and seeds starter categories", () => {
    const db = getDb();
    expect(columnNames("wiki_pages")).not.toContain("category_id");

    const categories = listCategories();
    expect(categories).toHaveLength(5);
    expect(categories.map((category) => category.slug).sort()).toEqual(
      [
        "community-operations",
        "events-gatherings",
        "guides-how-tos",
        "local-resources",
        "projects-builds",
      ].sort(),
    );
    expect(categories.every((category) => category.description.length > 0)).toBe(true);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const names = tables.map((table) => table.name);
    expect(names).toContain("categories");
    expect(names).toContain("curator_actions");
    expect(columnNames("wiki_pages")).toContain("category_id");
    expect(listCuratorLogs()).toEqual([]);

    // Idempotent: calling again does not duplicate seeds.
    expect(listCategories()).toHaveLength(5);
  });
});

function mockVoiceClassify(
  spaceScores: Record<string, number>,
  categoryScores: Record<string, number>,
  model = EMBEDDING_MODEL,
): ReturnType<typeof vi.fn> {
  return mockFetch(async (url, init) => {
    if (url.endsWith("/classify")) {
      const body = JSON.parse(String(init?.body)) as {
        text: string;
        candidates: Array<{ id: string; label: string; description: string }>;
        top_k?: number;
      };
      const isCategories = body.candidates.some((candidate) => candidate.id.startsWith("cat-"));
      const scoreMap = isCategories ? categoryScores : spaceScores;
      const scores = body.candidates.map((candidate) => ({
        id: candidate.id,
        label: candidate.label,
        score: scoreMap[candidate.id] ?? 0,
      }));
      return classifyResponse(
        scores.sort((a, b) => b.score - a.score).slice(0, body.top_k ?? 3),
        model,
      );
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
}

describe("classifyAndCuratePost", () => {
  it("uses local embeddings to assign a space and category and logs mutations", async () => {
    createWikiPage({
      slug: "community-pasta-night",
      title: "Community Pasta Night",
      category: "guide",
      markdownBody: "Fresh pasta, sauces, and shared kitchen cleanup.",
    });

    const fetchMock = mockVoiceClassify(
      { "kitchen-coffee": 0.72, "main-hall": 0.51 },
      { "cat-events-gatherings": 0.66, "cat-local-resources": 0.38 },
    );

    const result = await classifyAndCuratePost({
      title: "Community Pasta Night",
      summary: "Shared cooking evening",
      content: "Fresh pasta, sauces, and shared kitchen cleanup.",
      postSlug: "community-pasta-night",
      apply: true,
    });

    expect(result.spaceAction).toBe("assign");
    expect(result.categoryAction).toBe("assign");
    expect(result.space.id).toBe("kitchen-coffee");
    expect(result.category.id).toBe("cat-events-gatherings");
    expect(result.modelUsed).toBe(EMBEDDING_MODEL);
    expect(result.engine).toBe("local-embeddings");
    expect(result.applied).toBe(true);
    expect(result.reasoning).toContain("cosine 0.720");
    expect(result.reasoning).toContain("cosine 0.660");
    expect(result.actions.map((action) => action.action)).toContain("assign_post");

    const classifyCalls = fetchMock.mock.calls.filter((call) =>
      String(call[0]).endsWith("/classify"),
    );
    expect(classifyCalls).toHaveLength(2);
    expect(String(classifyCalls[0]?.[0])).toBe(`${VOICE_ENGINE_URL}/classify`);
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).endsWith("/api/chat")),
    ).toBe(false);

    const classifyBodies = classifyCalls.map(
      (call) =>
        JSON.parse(String(call[1]?.body)) as {
          text: string;
          candidates: Array<{ id: string; label: string; description: string }>;
        },
    );
    const spacePayload = classifyBodies.find((body) =>
      body.candidates.some((candidate) => candidate.id === "outdoor-courtyard"),
    );
    const categoryPayload = classifyBodies.find((body) =>
      body.candidates.some((candidate) => candidate.id === "cat-projects-builds"),
    );
    expect(spacePayload?.candidates.find((c) => c.id === "outdoor-courtyard")?.description).toMatch(
      /solar|garden|trails/i,
    );
    expect(
      categoryPayload?.candidates.find((c) => c.id === "cat-projects-builds")?.description,
    ).toMatch(/solar|water pump|hardware/i);

    const row = getDb()
      .prepare("SELECT category_id, room_id FROM wiki_pages WHERE slug = ?")
      .get("community-pasta-night") as { category_id: string | null; room_id: string | null };
    expect(row.category_id).toBe("cat-events-gatherings");
    expect(row.room_id).toBe("kitchen-coffee");

    const logs = listCuratorLogs();
    expect(logs.some((log) => log.action === "assign_post" && log.modelUsed === EMBEDDING_MODEL)).toBe(
      true,
    );
  });

  it("classifies solar, bike repair, and weekly dinner posts accurately via local embeddings", async () => {
    const cases: Array<{
      title: string;
      content: string;
      spaceScores: Record<string, number>;
      categoryScores: Record<string, number>;
      expectedSpace: string;
      expectedCategories: string[];
    }> = [
      {
        title: "Solar water pump for the garden",
        content: "A solar water pump irrigates the garden beds.",
        spaceScores: { "outdoor-courtyard": 0.71, "hardware-lab": 0.45 },
        categoryScores: { "cat-projects-builds": 0.68, "cat-local-resources": 0.39 },
        expectedSpace: "outdoor-courtyard",
        expectedCategories: ["cat-projects-builds"],
      },
      {
        title: "Bike repair corner",
        content: "Tools and a repair stand for fixing bikes in the courtyard.",
        spaceScores: { "outdoor-courtyard": 0.69, "hardware-lab": 0.52 },
        categoryScores: { "cat-projects-builds": 0.58, "cat-local-resources": 0.55 },
        expectedSpace: "outdoor-courtyard",
        expectedCategories: ["cat-projects-builds", "cat-local-resources"],
      },
      {
        title: "Weekly community dinner",
        content: "Shared cooking meal in the kitchen every Friday evening.",
        spaceScores: { "kitchen-coffee": 0.74, "main-hall": 0.57 },
        categoryScores: { "cat-events-gatherings": 0.67, "cat-local-resources": 0.36 },
        expectedSpace: "kitchen-coffee",
        expectedCategories: ["cat-events-gatherings"],
      },
    ];

    for (const testCase of cases) {
      mockVoiceClassify(testCase.spaceScores, testCase.categoryScores);
      const result = await classifyAndCuratePost({
        title: testCase.title,
        content: testCase.content,
        apply: false,
      });
      expect(result.engine).toBe("local-embeddings");
      expect(result.modelUsed).toBe(EMBEDDING_MODEL);
      expect(result.spaceAction).toBe("assign");
      expect(result.categoryAction).toBe("assign");
      expect(result.space.id).toBe(testCase.expectedSpace);
      expect(testCase.expectedCategories).toContain(result.category.id);
      expect(result.reasoning).toContain("cosine");
    }
  });

  it("proposes a clean new category when similarity is below the threshold", async () => {
    mockVoiceClassify(
      { "main-hall": 0.38, "quiet-coworking": 0.31 },
      { "cat-events-gatherings": 0.22, "cat-local-resources": 0.19, "cat-projects-builds": 0.18 },
    );

    const result = await classifyAndCuratePost({
      title: "Underwater basket weaving club",
      content: "Bobbin lace quarterly jam.",
      apply: true,
    });

    expect(result.engine).toBe("local-embeddings");
    expect(result.modelUsed).toBe(EMBEDDING_MODEL);
    expect(result.spaceAction).toBe("assign");
    expect(result.space.id).toBe("main-hall");
    expect(result.categoryAction).toBe("create");
    expect(result.category.name).toBe("Underwater Basket Weaving");
    expect(result.category.slug).toBe("underwater-basket-weaving");
    expect(result.reasoning).toContain("below 0.42");
    expect(result.applied).toBe(true);
    expect(result.actions.map((action) => action.action)).toContain("create_category");
    expect(
      listCategories().some((category) => category.name === "Underwater Basket Weaving"),
    ).toBe(true);
  });

  it("falls back deterministically to existing space and category when voice-engine is offline", async () => {
    offlineFetch();

    const result = await classifyAndCuratePost({
      title: "Autumn community gathering",
      content: "Join our weekly gathering with lightning talks in the shared hall.",
      apply: false,
    });

    expect(result.modelUsed).toBe("fallback");
    expect(result.engine).toBe("heuristic");
    expect(result.spaceAction).toBe("assign");
    expect(result.categoryAction).toBe("assign");
    expect(result.space.id).toBe("main-hall");
    expect(result.category.slug).toBe("events-gatherings");
    expect(result.applied).toBe(false);
    expect(result.actions).toEqual([]);
    expect(listCuratorLogs()).toEqual([]);
  });

  it("creates missing taxonomy deterministically without throwing when voice-engine is offline", async () => {
    offlineFetch();

    const eventCategory = listCategories().find((category) => category.slug === "events-gatherings");
    expect(eventCategory).toBeDefined();
    getDb().prepare("DELETE FROM categories WHERE id = ?").run(eventCategory!.id);

    const result = await classifyAndCuratePost({
      title: "Autumn community gathering",
      content: "Join our weekly gathering with lightning talks in the shared hall.",
      apply: true,
    });

    expect(result.modelUsed).toBe("fallback");
    expect(result.engine).toBe("heuristic");
    expect(result.categoryAction).toBe("create");
    expect(result.category.name).toBe("Events & Gatherings");
    expect(result.applied).toBe(true);
    expect(result.actions.map((action) => action.action)).toContain("create_category");
    expect(
      listCategories().some((category) => category.name === "Events & Gatherings"),
    ).toBe(true);
  });

  it("creates both a new space and category when nothing matches and voice-engine is offline", async () => {
    offlineFetch();

    const result = await classifyAndCuratePost({
      title: "Underwater basket weaving club",
      content: "Bobbin lace quarterly jam.",
      apply: true,
    });

    expect(result.modelUsed).toBe("fallback");
    expect(result.engine).toBe("heuristic");
    expect(result.spaceAction).toBe("create");
    expect(result.categoryAction).toBe("create");
    expect(result.space.name).toContain("Underwater Basket Weaving");
    expect(result.category.name).toBe("Underwater Basket Weaving");
    expect(result.applied).toBe(true);
    expect(result.actions.map((action) => action.action)).toEqual(
      expect.arrayContaining(["create_space", "create_category"]),
    );
  });

  it("derives a clean short fallback category name for a garden pump post", async () => {
    offlineFetch();

    const result = await classifyAndCuratePost({
      title: "Solar water pump for the garden",
      content: "A solar water pump irrigates the garden beds.",
      apply: false,
    });

    expect(result.engine).toBe("heuristic");
    expect(result.modelUsed).toBe("fallback");
    expect(result.categoryAction).toBe("create");
    expect(result.category.name).toBe("Solar Water Pump");
    expect(result.category.slug).toBe("solar-water-pump");
    expect(result.category.name).not.toMatch(/notes|for$/i);
    expect(result.space.name).toBeTruthy();
  });

  it("falls back to heuristic when voice-engine /classify returns an error", async () => {
    mockFetch(async (url) => {
      if (url.endsWith("/classify")) {
        return jsonResponse({ detail: "embeddings_unavailable" }, 503);
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await classifyAndCuratePost({
      title: "Solar water pump for the garden",
      content: "A solar water pump irrigates the garden beds.",
      apply: false,
    });

    expect(result.engine).toBe("heuristic");
    expect(result.modelUsed).toBe("fallback");
    expect(result.categoryAction).toBe("create");
    expect(result.category.name).toBe("Solar Water Pump");
  });
});

describe("organizeTaxonomy", () => {
  it("merges duplicate categories, reassigns posts, and refines sparse descriptions", async () => {
    listCategories();
    const db = getDb();
    const later = new Date(Date.now() + 5000).toISOString();

    db.prepare(
      `INSERT INTO categories
        (id, name, slug, description, space_id, color, icon, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
    ).run("cat-events-dup", "Events", "events", "", "#d97706", "folder", later, later);
    db.prepare(
      `INSERT INTO categories
        (id, name, slug, description, space_id, color, icon, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
    ).run("cat-build-lab", "Build Lab", "build-lab", "", "#059669", "hammer", later, later);

    createWikiPage({
      slug: "friday-potluck",
      title: "Friday Potluck",
      category: "guide",
      markdownBody: "Bring a dish and share recipes.",
    });
    db.prepare("UPDATE wiki_pages SET category_id = ? WHERE slug = ?").run(
      "cat-events-dup",
      "friday-potluck",
    );

    const dryRun = await organizeTaxonomy({ apply: false });
    expect(dryRun.applied).toBe(false);
    expect(dryRun.modelUsed).toBe("fallback");
    expect(dryRun.changes.some((change) => change.action === "merge_category")).toBe(true);
    expect(
      dryRun.changes.some(
        (change) => change.action === "edit_category" && change.targetId === "cat-build-lab",
      ),
    ).toBe(true);
    expect(listCategories().some((category) => category.id === "cat-events-dup")).toBe(true);
    expect(listCuratorLogs()).toEqual([]);

    const applied = await organizeTaxonomy({ apply: true });
    expect(applied.applied).toBe(true);
    expect(applied.summary).toContain("merge");

    const categories = listCategories();
    expect(categories.some((category) => category.id === "cat-events-dup")).toBe(false);
    expect(categories.some((category) => category.id === "cat-events-gatherings")).toBe(true);

    const buildLab = categories.find((category) => category.id === "cat-build-lab");
    expect(buildLab).toBeDefined();
    expect(buildLab!.description.length).toBeGreaterThanOrEqual(12);
    expect(buildLab!.description).not.toBe("");

    const potluck = getWikiPageBySlug("friday-potluck");
    expect(potluck).not.toBeNull();
    const row = db
      .prepare("SELECT category_id FROM wiki_pages WHERE slug = ?")
      .get("friday-potluck") as { category_id: string | null };
    expect(row.category_id).toBe("cat-events-gatherings");

    const logs = listCuratorLogs();
    expect(logs.some((log) => log.action === "merge_category")).toBe(true);
    expect(logs.some((log) => log.action === "edit_category" && log.targetId === "cat-build-lab")).toBe(
      true,
    );
    expect(logs.some((log) => log.action === "assign_post")).toBe(true);
  });

  it("assigns uncategorized posts through the fast local-embeddings path", async () => {
    createWikiPage({
      slug: "weekly-community-dinner",
      title: "Weekly community dinner",
      category: "guide",
      markdownBody: "Shared cooking meal in the kitchen every Friday evening.",
    });

    mockVoiceClassify(
      { "kitchen-coffee": 0.74, "main-hall": 0.57 },
      { "cat-events-gatherings": 0.67, "cat-local-resources": 0.36 },
    );

    const result = await organizeTaxonomy({ apply: true });

    expect(result.modelUsed).toBe(EMBEDDING_MODEL);
    expect(result.applied).toBe(true);
    const assignment = result.changes.find(
      (change) => change.action === "assign_post" && change.targetName === "Weekly community dinner",
    );
    expect(assignment).toBeDefined();
    expect(assignment?.reasoning).toContain("Events & Gatherings");

    const row = getDb()
      .prepare("SELECT category_id, room_id FROM wiki_pages WHERE slug = ?")
      .get("weekly-community-dinner") as { category_id: string | null; room_id: string | null };
    expect(row.category_id).toBe("cat-events-gatherings");
    expect(row.room_id).toBe("kitchen-coffee");
  });
});

describe("curator API routes", () => {
  it("GET /api/categories returns seeded categories", async () => {
    const response = await categoriesGet();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { categories: Array<{ slug: string }> };
    expect(body.categories).toHaveLength(5);
    expect(body.categories.some((category) => category.slug === "guides-how-tos")).toBe(true);
  });

  it("GET /api/curator/status reports ready when the model is present", async () => {
    const fetchMock = mockFetch(async (url) => {
      if (url.endsWith("/api/tags")) {
        return jsonResponse({ models: [{ name: "qwen2.5:1.5b" }] });
      }
      if (url.endsWith("/api/generate")) {
        return jsonResponse({ model: "qwen2.5:1.5b", done: true });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const response = await statusGet();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      available: boolean;
      model: string;
      state: string;
      endpoint: string;
      spacesCount: number;
      categoriesCount: number;
      actionsCount: number;
    };
    expect(body.available).toBe(true);
    expect(body.state).toBe("ready");
    expect(body.model).toBe("qwen2.5:1.5b");
    expect(body.endpoint).toBe("http://127.0.0.1:11434");
    expect(body.spacesCount).toBe(5);
    expect(body.categoriesCount).toBe(5);
    expect(body.actionsCount).toBe(0);

    const warmupCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).endsWith("/api/generate"),
    );
    expect(warmupCall).toBeDefined();
    const warmupBody = JSON.parse(String(warmupCall?.[1]?.body)) as {
      model: string;
      keep_alive: string;
      stream: boolean;
    };
    expect(warmupBody.model).toBe("qwen2.5:1.5b");
    expect(warmupBody.keep_alive).toBe("30m");
    expect(warmupBody.stream).toBe(false);
  });

  it("triggers a background pull when the model is missing", async () => {
    const fetchMock = mockFetch(async (url) => {
      if (url.endsWith("/api/tags")) {
        return jsonResponse({ models: [{ name: "llama3:8b" }] });
      }
      if (url.endsWith("/api/pull")) {
        return jsonResponse({ status: "success" });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const status = await getCuratorStatus();
    expect(status.available).toBe(false);
    expect(status.state).toBe("pulling");
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).endsWith("/api/pull")),
    ).toBe(true);
  });

  it("reports ready with local-embeddings when voice-engine embeddings are ready", async () => {
    const fetchMock = mockFetch(async (url) => {
      if (url.endsWith("/health")) {
        return jsonResponse({
          ok: true,
          embeddings: { ready: true, model: EMBEDDING_MODEL },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const status = await getCuratorStatus();
    expect(status.available).toBe(true);
    expect(status.state).toBe("ready");
    expect(status.model).toBe(EMBEDDING_MODEL);
    expect(status.engine).toBe("local-embeddings");
    expect(status.endpoint).toBe(VOICE_ENGINE_URL);
    expect(typeof status.latencyMs).toBe("number");
    expect(status.latencyMs).toBeGreaterThanOrEqual(0);
    expect(status.spacesCount).toBe(5);
    expect(status.categoriesCount).toBe(5);
    expect(status.actionsCount).toBe(0);
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).endsWith("/api/tags")),
    ).toBe(false);
  });

  it("reports fallback when Ollama is unreachable", async () => {
    offlineFetch();
    const status = await getCuratorStatus();
    expect(status.available).toBe(false);
    expect(status.state).toBe("fallback");
    expect(status.engine).toBe("heuristic");
  });

  it("POST /api/curator/classify validates input and returns local-embeddings classification", async () => {
    const host = cookieFor("host");
    const invalid = await classifyPost(makeJsonPost("/api/curator/classify", {}, host));
    expect(invalid.status).toBe(400);

    createWikiPage({
      slug: "weekly-lightning-talks",
      title: "Weekly lightning talks",
      category: "guide",
      markdownBody: "Short community demos in the main hall.",
    });

    mockVoiceClassify(
      { "main-hall": 0.73, "quiet-coworking": 0.41 },
      { "cat-events-gatherings": 0.69, "cat-projects-builds": 0.35 },
    );

    const response = await classifyPost(
      makeJsonPost(
        "/api/curator/classify",
        {
          title: "Weekly lightning talks",
          content: "Short community demos in the main hall.",
          postSlug: "weekly-lightning-talks",
          apply: true,
        },
        host,
      ),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      space: { id: string };
      category: { id: string };
      spaceAction: string;
      categoryAction: string;
      engine: string;
      modelUsed: string;
      applied: boolean;
      actions: Array<{ action: string }>;
    };
    expect(body.space.id).toBe("main-hall");
    expect(body.category.id).toBe("cat-events-gatherings");
    expect(body.spaceAction).toBe("assign");
    expect(body.categoryAction).toBe("assign");
    expect(body.engine).toBe("local-embeddings");
    expect(body.modelUsed).toBe(EMBEDDING_MODEL);
    expect(body.applied).toBe(true);
    expect(body.actions.length).toBeGreaterThan(0);

    const logsResponse = await logsGet(
      makeRequest("/api/curator/logs?limit=10", {}, host),
    );
    expect(logsResponse.status).toBe(200);
    const logsBody = (await logsResponse.json()) as { logs: Array<{ action: string }> };
    expect(logsBody.logs.length).toBeGreaterThan(0);
  });

  it("POST /api/curator/organize runs a dry-run by default and logs on apply", async () => {
    const host = cookieFor("host");
    const dry = await organizePost(
      makeRequest("/api/curator/organize", { method: "POST" }, host),
    );
    expect(dry.status).toBe(200);
    const dryBody = (await dry.json()) as {
      summary: string;
      changes: Array<{ action: string; targetType: string }>;
      applied: boolean;
    };
    expect(typeof dryBody.summary).toBe("string");
    expect(Array.isArray(dryBody.changes)).toBe(true);
    expect(dryBody.applied).toBe(false);

    const applied = await organizePost(
      makeJsonPost("/api/curator/organize", { apply: true }, host),
    );
    expect(applied.status).toBe(200);
    const appliedBody = (await applied.json()) as {
      summary: string;
      changes: unknown[];
      applied: boolean;
    };
    expect(appliedBody.applied).toBe(true);
    expect(appliedBody.changes.length).toBeGreaterThan(0);
    expect(listCuratorLogs().length).toBeGreaterThan(0);

    const bad = await organizePost(
      makeRequest(
        "/api/curator/organize",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "[]",
        },
        host,
      ),
    );
    expect(bad.status).toBe(400);
  });
});

describe("RBAC for curator API routes", () => {
  it("POST /api/curator/organize returns 401 unauth, 403 member, 200 host/admin", async () => {
    const unauth = await organizePost(
      makeRequest("/api/curator/organize", { method: "POST" }),
    );
    expect(unauth.status).toBe(401);
    expect(((await unauth.json()) as { error: string }).error).toBe("unauthenticated");

    const member = await organizePost(
      makeRequest("/api/curator/organize", { method: "POST" }, cookieFor("member")),
    );
    expect(member.status).toBe(403);
    expect(((await member.json()) as { error: string }).error).toBe("forbidden");

    const host = await organizePost(
      makeRequest("/api/curator/organize", { method: "POST" }, cookieFor("host")),
    );
    expect(host.status).toBe(200);

    const admin = await organizePost(
      makeRequest("/api/curator/organize", { method: "POST" }, cookieFor("admin")),
    );
    expect(admin.status).toBe(200);
  });

  it("POST /api/curator/classify enforces session, canEdit, and canManageRooms on apply", async () => {
    const body = {
      title: "Solar water pump for the garden",
      content: "A solar water pump irrigates the garden beds.",
    };

    const unauth = await classifyPost(makeJsonPost("/api/curator/classify", body));
    expect(unauth.status).toBe(401);
    expect(((await unauth.json()) as { error: string }).error).toBe("unauthenticated");

    const memberPreview = await classifyPost(
      makeJsonPost("/api/curator/classify", { ...body, apply: false }, cookieFor("member")),
    );
    expect(memberPreview.status).toBe(403);
    expect(((await memberPreview.json()) as { error: string }).error).toBe("forbidden");

    const memberApply = await classifyPost(
      makeJsonPost("/api/curator/classify", { ...body, apply: true }, cookieFor("member")),
    );
    expect(memberApply.status).toBe(403);
    expect(((await memberApply.json()) as { error: string }).error).toBe("forbidden");

    const host = await classifyPost(
      makeJsonPost("/api/curator/classify", { ...body, apply: true }, cookieFor("host")),
    );
    expect(host.status).toBe(200);

    const admin = await classifyPost(
      makeJsonPost("/api/curator/classify", { ...body, apply: false }, cookieFor("admin")),
    );
    expect(admin.status).toBe(200);
  });

  it("GET /api/curator/logs returns 401 unauth, 403 member, 200 host/admin", async () => {
    const unauth = await logsGet(makeRequest("/api/curator/logs"));
    expect(unauth.status).toBe(401);
    expect(((await unauth.json()) as { error: string }).error).toBe("unauthenticated");

    const member = await logsGet(
      makeRequest("/api/curator/logs", {}, cookieFor("member")),
    );
    expect(member.status).toBe(403);
    expect(((await member.json()) as { error: string }).error).toBe("forbidden");

    const host = await logsGet(
      makeRequest("/api/curator/logs", {}, cookieFor("host")),
    );
    expect(host.status).toBe(200);

    const admin = await logsGet(
      makeRequest("/api/curator/logs", {}, cookieFor("admin")),
    );
    expect(admin.status).toBe(200);
  });
});
