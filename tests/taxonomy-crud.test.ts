import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as categoriesGet, POST as categoriesPost } from "@/app/api/categories/route";
import {
  DELETE as categoryDelete,
  GET as categoryGet,
  PATCH as categoryPatch,
} from "@/app/api/categories/[id]/route";
import { GET as spacesGet, POST as spacesPost } from "@/app/api/spaces/route";
import {
  DELETE as spaceDelete,
  GET as spaceGet,
  PATCH as spacePatch,
} from "@/app/api/spaces/[id]/route";
import { DELETE as roomDelete } from "@/app/api/rooms/[id]/route";
import {
  closeDb,
  createRoom,
  createWikiPage,
  deleteRoom,
  getDb,
  getRoom,
  listRooms,
  setWikiPageCategoryId,
} from "@/lib/db";
import { listCategories, listCuratorLogs } from "@/lib/curator";
import { createDemoSession } from "@/lib/demo-data";
import { SESSION_COOKIE_NAME, sealSession } from "@/lib/session";
import {
  createCategory,
  deleteCategory,
  getCategory,
  logSpaceAction,
  updateCategory,
} from "@/lib/taxonomy";

const BASE = "http://localhost:3000";
const SECRET = "taxonomy-test-secret-0123456789abcdef0123456789abcdef";

type Role = "viewer" | "member" | "host" | "admin";

function cookieFor(role: Role): string {
  const base = createDemoSession("valleyofthecommons.com");
  const session =
    role === "host"
      ? { ...base, steward: true }
      : role === "admin"
        ? { ...base, email: "dev@belfry.local" }
        : role === "viewer"
          ? { ...base, hubRole: "viewer" as const }
          : base;
  return `${SESSION_COOKIE_NAME}=${sealSession(session)}`;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
}

function makeRequest(pathname: string, options: RequestOptions = {}): NextRequest {
  const headers = new Headers({ Accept: "application/json" });
  if (options.cookie) headers.set("cookie", options.cookie);
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.body);
  }
  return new NextRequest(new URL(pathname, BASE), {
    method: options.method ?? "GET",
    headers,
    body,
  });
}

function routeContext(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

function pageCategoryId(slug: string): string | null {
  const row = getDb()
    .prepare("SELECT category_id FROM wiki_pages WHERE slug = ?")
    .get(slug) as { category_id: string | null } | undefined;
  return row?.category_id ?? null;
}

function pageRoomId(slug: string): string | null {
  const row = getDb().prepare("SELECT room_id FROM wiki_pages WHERE slug = ?").get(slug) as
    | { room_id: string | null }
    | undefined;
  return row?.room_id ?? null;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DOMAIN", "valleyofthecommons.com");
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");
  vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
  vi.stubEnv("GEMINI_API_KEY", "");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-taxonomy-"));
  vi.stubEnv("DATA_DIR", dir);
  closeDb();
});

afterEach(() => {
  closeDb();
  const dir = process.env.DATA_DIR;
  if (dir && dir.includes("hub-wiki-taxonomy-")) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Category CRUD data layer", () => {
  it("creates categories with unique UUID ids and slugs and logs create_category", () => {
    const first = createCategory(
      {
        name: "Garden Projects",
        description: "Planting and irrigation",
        color: "#123456",
        spaceId: "outdoor-courtyard",
      },
      "Avery Host",
    );
    const second = createCategory({ name: "Garden Projects" });

    expect(first.id).not.toBe(second.id);
    expect(first.id.length).toBeGreaterThan(10);
    expect(first.slug).toBe("garden-projects");
    expect(second.slug).toBe("garden-projects-2");
    expect(first.color).toBe("#123456");
    expect(first.spaceId).toBe("outdoor-courtyard");
    expect(second.color).toBe("#d97706");

    const fetched = getCategory(first.id);
    expect(fetched).toMatchObject({
      id: first.id,
      name: "Garden Projects",
      description: "Planting and irrigation",
      spaceId: "outdoor-courtyard",
    });
    expect(getCategory("missing-category")).toBeNull();

    const logs = listCuratorLogs();
    const log = logs.find((entry) => entry.action === "create_category" && entry.targetId === first.id);
    expect(log).toBeDefined();
    expect(log?.targetType).toBe("category");
    expect(log?.targetName).toBe("Garden Projects");
    expect(log?.modelUsed).toBe("Avery Host");
  });

  it("updates category fields, regenerates slugs safely on rename, and logs edit_category", () => {
    const existing = createCategory({ name: "Guides & How-Tos" });
    const category = createCategory({ name: "Solar Notes", description: "Old notes" });

    const renamed = updateCategory(
      category.id,
      {
        name: "Solar Energy Notes",
        description: "Updated notes",
        color: "#abcdef",
        icon: "sun",
        spaceId: null,
      },
      "host@example.org",
    );
    expect(renamed).not.toBeNull();
    expect(renamed?.name).toBe("Solar Energy Notes");
    expect(renamed?.slug).toBe("solar-energy-notes");
    expect(renamed?.description).toBe("Updated notes");
    expect(renamed?.color).toBe("#abcdef");
    expect(renamed?.icon).toBe("sun");
    expect(renamed?.spaceId).toBeNull();

    // Renaming onto an existing slug produces a unique slug rather than colliding.
    const collided = updateCategory(category.id, { name: "Guides & How-Tos" });
    expect(collided?.slug).not.toBe(existing.slug);
    expect(collided?.slug.startsWith("guides-and-how-tos")).toBe(true);
    expect(listCategories().some((entry) => entry.slug === existing.slug)).toBe(true);

    // Updating only the description preserves the existing slug.
    const renamedAgain = updateCategory(collided!.id, { name: "Renamed Category" });
    const descriptionOnly = updateCategory(renamedAgain!.id, { description: "Just description" });
    expect(descriptionOnly?.slug).toBe(renamedAgain?.slug);
    expect(descriptionOnly?.description).toBe("Just description");

    expect(updateCategory("missing-category", { name: "Nope" })).toBeNull();

    const logs = listCuratorLogs();
    expect(
      logs.some(
        (entry) =>
          entry.action === "edit_category" &&
          entry.targetId === category.id &&
          entry.modelUsed === "host@example.org",
      ),
    ).toBe(true);
  });

  it("deletes a category, unlinks posts by default, and logs delete_category", () => {
    const category = createCategory({ name: "Temporary Topic" });
    createWikiPage({
      slug: "temp-topic-post",
      title: "Temp topic post",
      category: "guide",
    });
    const page = getDb()
      .prepare("SELECT id FROM wiki_pages WHERE slug = ?")
      .get("temp-topic-post") as { id: string };
    setWikiPageCategoryId(page.id, category.id);
    expect(pageCategoryId("temp-topic-post")).toBe(category.id);

    const result = deleteCategory(category.id, undefined, "host@example.org");
    expect(result).toEqual({
      deleted: true,
      id: category.id,
      unlinkedPosts: 1,
      reassignedTo: null,
    });
    expect(getCategory(category.id)).toBeNull();
    expect(pageCategoryId("temp-topic-post")).toBeNull();

    const log = listCuratorLogs().find(
      (entry) => String(entry.action) === "delete_category" && entry.targetId === category.id,
    );
    expect(log).toBeDefined();
    expect(log?.modelUsed).toBe("host@example.org");

    expect(deleteCategory(category.id)).toBeNull();
  });

  it("reassigns posts to a valid target category and ignores invalid or self targets", () => {
    const source = createCategory({ name: "Source Category" });
    const target = createCategory({ name: "Target Category" });
    createWikiPage({ slug: "reassign-post", title: "Reassign post", category: "guide" });
    const page = getDb()
      .prepare("SELECT id FROM wiki_pages WHERE slug = ?")
      .get("reassign-post") as { id: string };
    setWikiPageCategoryId(page.id, source.id);

    const reassigned = deleteCategory(source.id, target.id);
    expect(reassigned?.unlinkedPosts).toBe(1);
    expect(reassigned?.reassignedTo).toBe(target.id);
    expect(pageCategoryId("reassign-post")).toBe(target.id);
    expect(getCategory(source.id)).toBeNull();

    // Invalid target (a non-existent id) falls back to unlinking.
    const second = createCategory({ name: "Second Source" });
    createWikiPage({ slug: "reassign-invalid", title: "Invalid target", category: "guide" });
    const page2 = getDb()
      .prepare("SELECT id FROM wiki_pages WHERE slug = ?")
      .get("reassign-invalid") as { id: string };
    setWikiPageCategoryId(page2.id, second.id);

    const unlinked = deleteCategory(second.id, "does-not-exist");
    expect(unlinked?.unlinkedPosts).toBe(1);
    expect(unlinked?.reassignedTo).toBeNull();
    expect(pageCategoryId("reassign-invalid")).toBeNull();
  });
});

describe("Category API routes", () => {
  it("creates, reads, updates, and deletes categories via the API", async () => {
    const host = cookieFor("host");

    // GET is public.
    const initial = await categoriesGet();
    expect(initial.status).toBe(200);
    const initialBody = (await initial.json()) as { categories: unknown[] };
    expect(initialBody.categories.length).toBeGreaterThanOrEqual(5);

    const createRes = await categoriesPost(
      makeRequest("/api/categories", {
        method: "POST",
        cookie: host,
        body: {
          name: "Garden Club",
          description: "Seed swaps",
          color: "#228833",
          spaceId: "outdoor-courtyard",
        },
      }),
    );
    expect(createRes.status).toBe(201);
    const createBody = (await createRes.json()) as {
      category: { id: string; name: string; slug: string; spaceId: string | null };
    };
    expect(createBody.category.name).toBe("Garden Club");
    expect(createBody.category.slug).toBe("garden-club");
    expect(createBody.category.spaceId).toBe("outdoor-courtyard");

    const id = createBody.category.id;

    const getRes = await categoryGet(makeRequest(`/api/categories/${id}`), routeContext(id));
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { category: { id: string } };
    expect(getBody.category.id).toBe(id);

    const missingGet = await categoryGet(
      makeRequest("/api/categories/nope"),
      routeContext("nope"),
    );
    expect(missingGet.status).toBe(404);

    const patchRes = await categoryPatch(
      makeRequest(`/api/categories/${id}`, {
        method: "PATCH",
        cookie: host,
        body: { name: "Garden Collective", description: "Seed swaps and tools" },
      }),
      routeContext(id),
    );
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      category: { name: string; slug: string; description: string };
    };
    expect(patchBody.category.name).toBe("Garden Collective");
    expect(patchBody.category.slug).toBe("garden-collective");
    expect(patchBody.category.description).toBe("Seed swaps and tools");

    const missingPatch = await categoryPatch(
      makeRequest("/api/categories/nope", {
        method: "PATCH",
        cookie: host,
        body: { name: "Nope" },
      }),
      routeContext("nope"),
    );
    expect(missingPatch.status).toBe(404);

    const deleteRes = await categoryDelete(
      makeRequest(`/api/categories/${id}`, { method: "DELETE", cookie: host }),
      routeContext(id),
    );
    expect(deleteRes.status).toBe(200);
    const deleteBody = (await deleteRes.json()) as {
      deleted: boolean;
      id: string;
      unlinkedPosts: number;
    };
    expect(deleteBody).toEqual({ deleted: true, id, unlinkedPosts: 0 });
    expect(getCategory(id)).toBeNull();

    const missingDelete = await categoryDelete(
      makeRequest("/api/categories/nope", { method: "DELETE", cookie: host }),
      routeContext("nope"),
    );
    expect(missingDelete.status).toBe(404);
  });

  it("supports reassigning posts via query string and JSON body on DELETE", async () => {
    const host = cookieFor("host");
    const target = createCategory({ name: "Target API Category" });
    const sourceA = createCategory({ name: "Source Query" });
    const sourceB = createCategory({ name: "Source Body" });

    createWikiPage({ slug: "query-reassign-post", title: "Query reassign", category: "guide" });
    createWikiPage({ slug: "body-reassign-post", title: "Body reassign", category: "guide" });
    for (const [slug, categoryId] of [
      ["query-reassign-post", sourceA.id],
      ["body-reassign-post", sourceB.id],
    ] as const) {
      const page = getDb().prepare("SELECT id FROM wiki_pages WHERE slug = ?").get(slug) as {
        id: string;
      };
      setWikiPageCategoryId(page.id, categoryId);
    }

    const queryRes = await categoryDelete(
      makeRequest(`/api/categories/${sourceA.id}?reassignTo=${target.id}`, {
        method: "DELETE",
        cookie: host,
      }),
      routeContext(sourceA.id),
    );
    expect(queryRes.status).toBe(200);
    const queryBody = (await queryRes.json()) as { deleted: boolean; unlinkedPosts: number };
    expect(queryBody.unlinkedPosts).toBe(1);
    expect(pageCategoryId("query-reassign-post")).toBe(target.id);

    const bodyRes = await categoryDelete(
      makeRequest(`/api/categories/${sourceB.id}`, {
        method: "DELETE",
        cookie: host,
        body: { reassignTo: target.id },
      }),
      routeContext(sourceB.id),
    );
    expect(bodyRes.status).toBe(200);
    expect(pageCategoryId("body-reassign-post")).toBe(target.id);
  });
});

describe("Space CRUD data layer and API routes", () => {
  it("creates, reads, updates, deletes spaces and safely unlinks posts/categories", async () => {
    const host = cookieFor("host");

    // GET /api/spaces is public.
    const listRes = await spacesGet();
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { spaces: Array<{ id: string }> };
    expect(listBody.spaces.length).toBeGreaterThanOrEqual(5);

    const createRes = await spacesPost(
      makeRequest("/api/spaces", {
        method: "POST",
        cookie: host,
        body: {
          name: "Rooftop Garden",
          zoneType: "outdoor",
          color: "#22aa55",
          description: "Herbs and tomatoes",
          floor: 2,
        },
      }),
    );
    expect(createRes.status).toBe(201);
    const createBody = (await createRes.json()) as {
      space: { id: string; name: string; zoneType: string; color: string; description: string };
    };
    const spaceId = createBody.space.id;
    expect(createBody.space.name).toBe("Rooftop Garden");
    expect(createBody.space.zoneType).toBe("outdoor");
    expect(createBody.space.color).toBe("#22aa55");
    expect(createBody.space.description).toBe("Herbs and tomatoes");

    const getRes = await spaceGet(makeRequest(`/api/spaces/${spaceId}`), routeContext(spaceId));
    expect(getRes.status).toBe(200);
    const missingGet = await spaceGet(
      makeRequest("/api/spaces/missing-space"),
      routeContext("missing-space"),
    );
    expect(missingGet.status).toBe(404);

    const patchRes = await spacePatch(
      makeRequest(`/api/spaces/${spaceId}`, {
        method: "PATCH",
        cookie: host,
        body: { name: "Rooftop Orchard", color: "#3366cc", description: "Fruit trees" },
      }),
      routeContext(spaceId),
    );
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      space: { name: string; color: string; description: string };
    };
    expect(patchBody.space.name).toBe("Rooftop Orchard");
    expect(patchBody.space.color).toBe("#3366cc");
    expect(patchBody.space.description).toBe("Fruit trees");

    const missingPatch = await spacePatch(
      makeRequest("/api/spaces/missing-space", {
        method: "PATCH",
        cookie: host,
        body: { name: "Nope" },
      }),
      routeContext("missing-space"),
    );
    expect(missingPatch.status).toBe(404);

    // Link a post and a category to the space, then delete it.
    const category = createCategory({ name: "Rooftop Category", spaceId });
    createWikiPage({
      slug: "rooftop-post",
      title: "Rooftop post",
      category: "guide",
      roomId: spaceId,
    });
    expect(pageRoomId("rooftop-post")).toBe(spaceId);

    const deleteRes = await spaceDelete(
      makeRequest(`/api/spaces/${spaceId}`, { method: "DELETE", cookie: host }),
      routeContext(spaceId),
    );
    expect(deleteRes.status).toBe(200);
    const deleteBody = (await deleteRes.json()) as {
      deleted: boolean;
      id: string;
      unlinkedPosts: number;
      unlinkedCategories: number;
    };
    expect(deleteBody).toEqual({
      deleted: true,
      id: spaceId,
      unlinkedPosts: 1,
      unlinkedCategories: 1,
    });
    expect(getRoom(spaceId)).toBeNull();
    expect(pageRoomId("rooftop-post")).toBeNull();
    expect(getCategory(category.id)?.spaceId).toBeNull();

    const spaceAfterDelete = await spaceGet(
      makeRequest(`/api/spaces/${spaceId}`),
      routeContext(spaceId),
    );
    expect(spaceAfterDelete.status).toBe(404);

    const missingDelete = await spaceDelete(
      makeRequest("/api/spaces/missing-space", { method: "DELETE", cookie: host }),
      routeContext("missing-space"),
    );
    expect(missingDelete.status).toBe(404);

    const logs = listCuratorLogs();
    expect(
      logs.some(
        (entry) =>
          String(entry.action) === "delete_space" &&
          entry.targetId === spaceId &&
          entry.targetName === "Rooftop Orchard",
      ),
    ).toBe(true);
    expect(logs.some((entry) => entry.action === "create_space" && entry.targetId === spaceId)).toBe(
      true,
    );
    expect(logs.some((entry) => entry.action === "edit_space" && entry.targetId === spaceId)).toBe(
      true,
    );
  });

  it("deleteRoom is transactional, counts unlinks, and reports missing rooms", () => {
    expect(deleteRoom("missing-room")).toEqual({
      deleted: false,
      unlinkedPosts: 0,
      unlinkedCategories: 0,
    });

    const room = createRoom({ id: "temp-room", name: "Temp Room" });
    createCategory({ name: "Temp Room Category", spaceId: room.id });
    createWikiPage({
      slug: "temp-room-post",
      title: "Temp room post",
      category: "guide",
      roomId: room.id,
    });

    const result = deleteRoom(room.id);
    expect(result).toEqual({ deleted: true, unlinkedPosts: 1, unlinkedCategories: 1 });
    expect(listRooms().some((entry) => entry.id === room.id)).toBe(false);
    expect(pageRoomId("temp-room-post")).toBeNull();

    // Logging helper writes space-targeted entries.
    logSpaceAction("create_space", "manual-space", "Manual Space", "Created manually.", "tester");
    const log = listCuratorLogs().find(
      (entry) => entry.targetId === "manual-space" && entry.action === "create_space",
    );
    expect(log).toMatchObject({
      targetType: "space",
      targetName: "Manual Space",
      reasoning: "Created manually.",
      modelUsed: "tester",
    });
  });

  it("DELETE /api/rooms/[id] deletes rooms and unlinks posts", async () => {
    const host = cookieFor("host");
    const room = createRoom({ id: "legacy-room", name: "Legacy Room" });
    createWikiPage({
      slug: "legacy-room-post",
      title: "Legacy room post",
      category: "guide",
      roomId: room.id,
    });

    const res = await roomDelete(
      makeRequest(`/api/rooms/${room.id}`, { method: "DELETE", cookie: host }),
      routeContext(room.id),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      deleted: boolean;
      id: string;
      unlinkedPosts: number;
      unlinkedCategories: number;
    };
    expect(body).toEqual({
      deleted: true,
      id: room.id,
      unlinkedPosts: 1,
      unlinkedCategories: 0,
    });
    expect(getRoom(room.id)).toBeNull();
    expect(pageRoomId("legacy-room-post")).toBeNull();

    const missing = await roomDelete(
      makeRequest("/api/rooms/legacy-room", { method: "DELETE", cookie: host }),
      routeContext("legacy-room"),
    );
    expect(missing.status).toBe(404);
  });
});

describe("RBAC for taxonomy mutations", () => {
  it("enforces 401 unauthenticated and 403 for members on category mutations, allowing host and admin", async () => {
    const category = createCategory({ name: "RBAC Category" });
    const id = category.id;

    // POST
    const unauthPost = await categoriesPost(
      makeRequest("/api/categories", { method: "POST", body: { name: "No Auth" } }),
    );
    expect(unauthPost.status).toBe(401);
    expect(((await unauthPost.json()) as { error: string }).error).toBe("unauthenticated");

    const memberPost = await categoriesPost(
      makeRequest("/api/categories", {
        method: "POST",
        cookie: cookieFor("member"),
        body: { name: "Member Category" },
      }),
    );
    expect(memberPost.status).toBe(403);
    const memberPostBody = (await memberPost.json()) as { error: string; message: string };
    expect(memberPostBody.error).toBe("forbidden");
    expect(memberPostBody.message).toMatch(/hosts? and admins?/i);
    expect(listCategories().some((entry) => entry.name === "Member Category")).toBe(false);

    const viewerPost = await categoriesPost(
      makeRequest("/api/categories", {
        method: "POST",
        cookie: cookieFor("viewer"),
        body: { name: "Viewer Category" },
      }),
    );
    expect(viewerPost.status).toBe(403);

    const hostPost = await categoriesPost(
      makeRequest("/api/categories", {
        method: "POST",
        cookie: cookieFor("host"),
        body: { name: "Host Created Category" },
      }),
    );
    expect(hostPost.status).toBe(201);

    const adminPost = await categoriesPost(
      makeRequest("/api/categories", {
        method: "POST",
        cookie: cookieFor("admin"),
        body: { name: "Admin Created Category" },
      }),
    );
    expect(adminPost.status).toBe(201);

    // PATCH
    const unauthPatch = await categoryPatch(
      makeRequest(`/api/categories/${id}`, {
        method: "PATCH",
        body: { description: "Nope" },
      }),
      routeContext(id),
    );
    expect(unauthPatch.status).toBe(401);

    const memberPatch = await categoryPatch(
      makeRequest(`/api/categories/${id}`, {
        method: "PATCH",
        cookie: cookieFor("member"),
        body: { description: "Nope" },
      }),
      routeContext(id),
    );
    expect(memberPatch.status).toBe(403);

    const hostPatch = await categoryPatch(
      makeRequest(`/api/categories/${id}`, {
        method: "PATCH",
        cookie: cookieFor("host"),
        body: { description: "Host edited" },
      }),
      routeContext(id),
    );
    expect(hostPatch.status).toBe(200);

    const adminPatch = await categoryPatch(
      makeRequest(`/api/categories/${id}`, {
        method: "PATCH",
        cookie: cookieFor("admin"),
        body: { description: "Admin edited" },
      }),
      routeContext(id),
    );
    expect(adminPatch.status).toBe(200);

    // DELETE
    const unauthDelete = await categoryDelete(
      makeRequest(`/api/categories/${id}`, { method: "DELETE" }),
      routeContext(id),
    );
    expect(unauthDelete.status).toBe(401);

    const memberDelete = await categoryDelete(
      makeRequest(`/api/categories/${id}`, {
        method: "DELETE",
        cookie: cookieFor("member"),
      }),
      routeContext(id),
    );
    expect(memberDelete.status).toBe(403);
    expect(getCategory(id)).not.toBeNull();

    const hostDeleteTarget = createCategory({ name: "Host Delete Target" });
    const hostDelete = await categoryDelete(
      makeRequest(`/api/categories/${hostDeleteTarget.id}`, {
        method: "DELETE",
        cookie: cookieFor("host"),
      }),
      routeContext(hostDeleteTarget.id),
    );
    expect(hostDelete.status).toBe(200);

    const adminDeleteTarget = createCategory({ name: "Admin Delete Target" });
    const adminDelete = await categoryDelete(
      makeRequest(`/api/categories/${adminDeleteTarget.id}`, {
        method: "DELETE",
        cookie: cookieFor("admin"),
      }),
      routeContext(adminDeleteTarget.id),
    );
    expect(adminDelete.status).toBe(200);
  });

  it("enforces 401/403 on space and room mutations, allowing host and admin", async () => {
    const existing = createRoom({ id: "rbac-space", name: "RBAC Space" });

    // POST /api/spaces
    const unauthPost = await spacesPost(
      makeRequest("/api/spaces", { method: "POST", body: { name: "No Auth Space" } }),
    );
    expect(unauthPost.status).toBe(401);

    const memberPost = await spacesPost(
      makeRequest("/api/spaces", {
        method: "POST",
        cookie: cookieFor("member"),
        body: { name: "Member Space" },
      }),
    );
    expect(memberPost.status).toBe(403);
    const memberBody = (await memberPost.json()) as { error: string; message: string };
    expect(memberBody.error).toBe("forbidden");
    expect(memberBody.message).toMatch(/hosts? and admins?/i);

    const hostPost = await spacesPost(
      makeRequest("/api/spaces", {
        method: "POST",
        cookie: cookieFor("host"),
        body: { name: "Host Space" },
      }),
    );
    expect(hostPost.status).toBe(201);
    const hostSpace = ((await hostPost.json()) as { space: { id: string } }).space;

    const adminPost = await spacesPost(
      makeRequest("/api/spaces", {
        method: "POST",
        cookie: cookieFor("admin"),
        body: { name: "Admin Space" },
      }),
    );
    expect(adminPost.status).toBe(201);
    const adminSpace = ((await adminPost.json()) as { space: { id: string } }).space;

    // PATCH /api/spaces/[id]
    const unauthPatch = await spacePatch(
      makeRequest(`/api/spaces/${existing.id}`, {
        method: "PATCH",
        body: { name: "Nope" },
      }),
      routeContext(existing.id),
    );
    expect(unauthPatch.status).toBe(401);

    const memberPatch = await spacePatch(
      makeRequest(`/api/spaces/${existing.id}`, {
        method: "PATCH",
        cookie: cookieFor("member"),
        body: { name: "Nope" },
      }),
      routeContext(existing.id),
    );
    expect(memberPatch.status).toBe(403);

    const hostPatch = await spacePatch(
      makeRequest(`/api/spaces/${existing.id}`, {
        method: "PATCH",
        cookie: cookieFor("host"),
        body: { description: "Host updated" },
      }),
      routeContext(existing.id),
    );
    expect(hostPatch.status).toBe(200);

    const adminPatch = await spacePatch(
      makeRequest(`/api/spaces/${existing.id}`, {
        method: "PATCH",
        cookie: cookieFor("admin"),
        body: { description: "Admin updated" },
      }),
      routeContext(existing.id),
    );
    expect(adminPatch.status).toBe(200);

    // DELETE /api/spaces/[id]
    const unauthDelete = await spaceDelete(
      makeRequest(`/api/spaces/${hostSpace.id}`, { method: "DELETE" }),
      routeContext(hostSpace.id),
    );
    expect(unauthDelete.status).toBe(401);

    const memberDelete = await spaceDelete(
      makeRequest(`/api/spaces/${hostSpace.id}`, {
        method: "DELETE",
        cookie: cookieFor("member"),
      }),
      routeContext(hostSpace.id),
    );
    expect(memberDelete.status).toBe(403);
    expect(getRoom(hostSpace.id)).not.toBeNull();

    const hostDelete = await spaceDelete(
      makeRequest(`/api/spaces/${hostSpace.id}`, {
        method: "DELETE",
        cookie: cookieFor("host"),
      }),
      routeContext(hostSpace.id),
    );
    expect(hostDelete.status).toBe(200);

    const adminDelete = await spaceDelete(
      makeRequest(`/api/spaces/${adminSpace.id}`, {
        method: "DELETE",
        cookie: cookieFor("admin"),
      }),
      routeContext(adminSpace.id),
    );
    expect(adminDelete.status).toBe(200);

    // DELETE /api/rooms/[id]
    const room = createRoom({ id: "rbac-room", name: "RBAC Room" });
    const unauthRoomDelete = await roomDelete(
      makeRequest(`/api/rooms/${room.id}`, { method: "DELETE" }),
      routeContext(room.id),
    );
    expect(unauthRoomDelete.status).toBe(401);

    const memberRoomDelete = await roomDelete(
      makeRequest(`/api/rooms/${room.id}`, {
        method: "DELETE",
        cookie: cookieFor("member"),
      }),
      routeContext(room.id),
    );
    expect(memberRoomDelete.status).toBe(403);
    expect(getRoom(room.id)).not.toBeNull();

    const hostRoomDelete = await roomDelete(
      makeRequest(`/api/rooms/${room.id}`, {
        method: "DELETE",
        cookie: cookieFor("host"),
      }),
      routeContext(room.id),
    );
    expect(hostRoomDelete.status).toBe(200);

    // GET remains public.
    const publicSpaces = await spacesGet();
    expect(publicSpaces.status).toBe(200);
  });
});
