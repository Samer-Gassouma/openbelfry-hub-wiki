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
  listRooms,
} from "@/lib/db";
import {
  classifyAndCuratePost,
  getCuratorStatus,
  listCategories,
  listCuratorLogs,
  organizeTaxonomy,
} from "@/lib/curator";

const BASE = "http://localhost:3000";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function chatResponse(decision: Record<string, unknown>): Response {
  return jsonResponse({
    message: { role: "assistant", content: JSON.stringify(decision) },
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
): NextRequest {
  return new NextRequest(new URL(pathname, BASE), init);
}

function makeJsonPost(pathname: string, body: unknown): NextRequest {
  return makeRequest(pathname, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function columnNames(table: string): string[] {
  const rows = getDb().prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-curator-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("OLLAMA_URL", "http://127.0.0.1:11434");
  vi.stubEnv("LOCAL_AGENT_MODEL", "qwen2.5:1.5b");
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

describe("classifyAndCuratePost", () => {
  it("uses mocked Ollama JSON to assign an existing space and category and logs mutations", async () => {
    createWikiPage({
      slug: "community-pasta-night",
      title: "Community Pasta Night",
      category: "guide",
      markdownBody: "Fresh pasta, sauces, and shared kitchen cleanup.",
    });

    const fetchMock = mockFetch(async (url) => {
      if (url.endsWith("/api/chat")) {
        return chatResponse({
          spaceAction: "assign",
          spaceId: "kitchen-coffee",
          categoryAction: "assign",
          categoryId: "cat-events-gatherings",
          reasoning: "Cooking gathering belongs in the kitchen and events category.",
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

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
    expect(result.modelUsed).toBe("qwen2.5:1.5b");
    expect(result.engine).toBe("ollama");
    expect(result.applied).toBe(true);
    expect(result.reasoning).toContain("kitchen");
    expect(result.actions.map((action) => action.action)).toContain("assign_post");

    const chatCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).endsWith("/api/chat"),
    );
    expect(chatCall).toBeDefined();
    const chatBody = JSON.parse(String(chatCall?.[1]?.body)) as {
      model: string;
      format: string;
      stream: boolean;
      keep_alive: string;
      options: { temperature: number; num_predict: number };
    };
    expect(chatBody.model).toBe("qwen2.5:1.5b");
    expect(chatBody.format).toBe("json");
    expect(chatBody.stream).toBe(false);
    expect(chatBody.keep_alive).toBe("30m");
    expect(chatBody.options).toEqual({ temperature: 0.2, num_predict: 220 });

    const row = getDb()
      .prepare("SELECT category_id, room_id FROM wiki_pages WHERE slug = ?")
      .get("community-pasta-night") as { category_id: string | null; room_id: string | null };
    expect(row.category_id).toBe("cat-events-gatherings");
    expect(row.room_id).toBe("kitchen-coffee");

    const logs = listCuratorLogs();
    expect(logs.some((log) => log.action === "assign_post")).toBe(true);
  });

  it("creates a new space and category when mocked Ollama proposes them", async () => {
    mockFetch(async (url) => {
      if (url.endsWith("/api/chat")) {
        return chatResponse({
          spaceAction: "create",
          spaceName: "Garden & Compost Yard",
          spaceDescription: "Outdoor beds, compost bins, and seasonal planting notes.",
          categoryAction: "create",
          categoryName: "Gardening & Compost",
          categoryDescription: "Planting calendars, compost routines, and garden harvests.",
          categoryColor: "#16a34a",
          categoryIcon: "sprout",
          reasoning: "No existing space or category covers the garden.",
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await classifyAndCuratePost({
      title: "Spring compost turning schedule",
      content: "How we rotate the compost bins and prep the garden beds.",
      apply: true,
    });

    expect(result.spaceAction).toBe("create");
    expect(result.categoryAction).toBe("create");
    expect(result.space.name).toBe("Garden & Compost Yard");
    expect(result.category.name).toBe("Gardening & Compost");
    expect(result.category.color).toBe("#16a34a");
    expect(result.modelUsed).toBe("qwen2.5:1.5b");
    expect(result.engine).toBe("ollama");
    expect(result.applied).toBe(true);
    expect(result.actions.map((action) => action.action)).toEqual(
      expect.arrayContaining(["create_space", "create_category"]),
    );

    expect(listRooms().some((room) => room.id === result.space.id)).toBe(true);
    const categories = listCategories();
    expect(categories).toHaveLength(6);
    expect(categories.some((category) => category.name === "Gardening & Compost")).toBe(true);

    const logs = listCuratorLogs();
    expect(logs.some((log) => log.action === "create_space")).toBe(true);
    expect(logs.some((log) => log.action === "create_category")).toBe(true);
  });

  it("falls back deterministically to existing space and category when Ollama is offline", async () => {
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

  it("creates missing taxonomy deterministically without throwing when Ollama is offline", async () => {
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

  it("creates both a new space and category when nothing matches and Ollama is offline", async () => {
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

  it("accepts Ollama JSON wrapped in prose or code fences", async () => {
    mockFetch(async (url) => {
      if (url.endsWith("/api/chat")) {
        return jsonResponse({
          message: {
            role: "assistant",
            content:
              '```json\n{"spaceAction":"assign","spaceId":"main-hall","categoryAction":"create","categoryName":"Solar Water Pump","categoryDescription":"Pump notes","reasoning":"Fits the hall."}\n```',
          },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await classifyAndCuratePost({
      title: "Solar water pump for the garden",
      content: "Building a solar water pump.",
      apply: false,
    });

    expect(result.engine).toBe("ollama");
    expect(result.modelUsed).toBe("qwen2.5:1.5b");
    expect(result.categoryAction).toBe("create");
    expect(result.category.name).toBe("Solar Water Pump");
    expect(result.reasoning).toBe("Fits the hall.");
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

  it("reports fallback when Ollama is unreachable", async () => {
    offlineFetch();
    const status = await getCuratorStatus();
    expect(status.available).toBe(false);
    expect(status.state).toBe("fallback");
  });

  it("POST /api/curator/classify validates input and returns classification", async () => {
    const invalid = await classifyPost(makeJsonPost("/api/curator/classify", {}));
    expect(invalid.status).toBe(400);

    createWikiPage({
      slug: "weekly-lightning-talks",
      title: "Weekly lightning talks",
      category: "guide",
      markdownBody: "Short community demos in the main hall.",
    });

    mockFetch(async (url) => {
      if (url.endsWith("/api/chat")) {
        return chatResponse({
          spaceAction: "assign",
          spaceId: "main-hall",
          categoryAction: "assign",
          categoryId: "cat-events-gatherings",
          reasoning: "Weekly talk in the hall.",
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const response = await classifyPost(
      makeJsonPost("/api/curator/classify", {
        title: "Weekly lightning talks",
        content: "Short community demos in the main hall.",
        postSlug: "weekly-lightning-talks",
        apply: true,
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      space: { id: string };
      category: { id: string };
      spaceAction: string;
      categoryAction: string;
      applied: boolean;
      actions: Array<{ action: string }>;
    };
    expect(body.space.id).toBe("main-hall");
    expect(body.category.id).toBe("cat-events-gatherings");
    expect(body.spaceAction).toBe("assign");
    expect(body.categoryAction).toBe("assign");
    expect(body.applied).toBe(true);
    expect(body.actions.length).toBeGreaterThan(0);

    const logsResponse = await logsGet(makeRequest("/api/curator/logs?limit=10"));
    expect(logsResponse.status).toBe(200);
    const logsBody = (await logsResponse.json()) as { logs: Array<{ action: string }> };
    expect(logsBody.logs.length).toBeGreaterThan(0);
  });

  it("POST /api/curator/organize runs a dry-run by default and logs on apply", async () => {
    const dry = await organizePost(makeRequest("/api/curator/organize", { method: "POST" }));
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
      makeJsonPost("/api/curator/organize", { apply: true }),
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
      makeRequest("/api/curator/organize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "[]",
      }),
    );
    expect(bad.status).toBe(400);
  });
});
