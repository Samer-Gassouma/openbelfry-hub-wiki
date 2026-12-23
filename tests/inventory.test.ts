import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as chatPost } from "@/app/api/chat/route";
import { GET as inventoryGet } from "@/app/api/inventory/route";
import {
  GET as inventoryCategoriesGet,
  POST as inventoryCategoriesPost,
} from "@/app/api/inventory/categories/route";
import {
  DELETE as inventoryCategoryDelete,
  PATCH as inventoryCategoryPatch,
} from "@/app/api/inventory/categories/[id]/route";
import {
  GET as inventoryItemsGet,
  POST as inventoryItemsPost,
} from "@/app/api/inventory/items/route";
import {
  DELETE as inventoryItemDelete,
  GET as inventoryItemGet,
  PATCH as inventoryItemPatch,
} from "@/app/api/inventory/items/[id]/route";
import { buildGroundedSystemPrompt } from "@/lib/chat-grounding";
import { closeDb, getDb } from "@/lib/db";
import { createDemoSession } from "@/lib/demo-data";
import {
  createInventoryCategory,
  createInventoryItem,
  deleteInventoryCategory,
  deleteInventoryItem,
  ensureInventoryTables,
  findInventoryAnswer,
  formatInventoryForChat,
  getInventoryCategoryById,
  getInventoryItemById,
  listInventory,
  listInventoryCategories,
  listInventoryItems,
  migrateInventoryImages,
  INVENTORY_ITEM_IMAGE_URLS,
  updateInventoryCategory,
  updateInventoryItem,
} from "@/lib/inventory";
import { SESSION_COOKIE_NAME, sealSession } from "@/lib/session";

const BASE = "http://localhost:3000";
const SECRET = "inventory-test-secret-0123456789abcdef0123456789abcdef";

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

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DOMAIN", "valleyofthecommons.com");
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");
  vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
  vi.stubEnv("GROQ_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-inventory-"));
  vi.stubEnv("DATA_DIR", dir);
  closeDb();
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  const dir = process.env.DATA_DIR;
  if (dir && dir.includes("hub-wiki-inventory-")) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("inventory seeding", () => {
  it("idempotently seeds 5 categories and 26 items across the Valley of the Commons", () => {
    const first = listInventory();
    expect(first.categories).toHaveLength(5);
    expect(first.categories.map((category) => category.slug)).toEqual([
      "hardware-tools",
      "music-instruments",
      "kitchen-coffee",
      "audio-av-gear",
      "outdoor-trails",
    ]);
    expect(first.items).toHaveLength(26);

    const perCategory = first.categories.map(
      (category) => first.items.filter((item) => item.categoryId === category.id).length,
    );
    expect(perCategory).toEqual([6, 5, 5, 5, 5]);

    const statuses = new Set(first.items.map((item) => item.status));
    expect(statuses).toEqual(new Set(["available", "in_use", "maintenance"]));

    // Room links match the rooms seeded in db.ts.
    const byCategory = (slug: string) =>
      first.items.filter(
        (item) =>
          item.categoryId === first.categories.find((category) => category.slug === slug)?.id,
      );
    expect(byCategory("hardware-tools").every((item) => item.roomId === "hardware-lab")).toBe(true);
    expect(byCategory("music-instruments").every((item) => item.roomId === "main-hall")).toBe(true);
    expect(byCategory("kitchen-coffee").every((item) => item.roomId === "kitchen-coffee")).toBe(
      true,
    );
    expect(byCategory("audio-av-gear").every((item) => item.roomId === "main-hall")).toBe(true);
    expect(
      byCategory("outdoor-trails").every((item) => item.roomId === "outdoor-courtyard"),
    ).toBe(true);

    // Calling ensure again and reopening the DB does not duplicate seed rows.
    ensureInventoryTables(getDb());
    expect(listInventoryCategories()).toHaveLength(5);
    expect(listInventoryItems()).toHaveLength(26);

    closeDb();
    const reopened = listInventory();
    expect(reopened.categories).toHaveLength(5);
    expect(reopened.items).toHaveLength(26);
  });

  it("does not reseed after categories have been customised or deleted", () => {
    const created = createInventoryCategory({ name: "Camping Extras", slug: "camping-extras" });
    expect(created.slug).toBe("camping-extras");
    expect(listInventoryCategories()).toHaveLength(6);

    expect(deleteInventoryCategory("inv-cat-hardware-tools")).toBe(true);
    expect(listInventoryCategories()).toHaveLength(5);
    expect(listInventoryItems()).toHaveLength(20);

    closeDb();
    expect(listInventoryCategories()).toHaveLength(5);
    expect(listInventoryItems()).toHaveLength(20);
  });

  it("seeds each item with its illustrated image URL", () => {
    const { items } = listInventory();
    for (const item of items) {
      expect(item.imageUrl).toBe(INVENTORY_ITEM_IMAGE_URLS[item.name]);
      expect(item.imageUrl).toMatch(/^\/images\/inventory\/[a-z0-9-]+\.png$/);
    }
    expect(getInventoryItemById("inv-item-hakko-soldering-station")?.imageUrl).toBe(
      "/images/inventory/soldering-station.png",
    );
  });

  it("backfills missing image URLs idempotently and preserves custom ones", () => {
    listInventory();
    const db = getDb();
    db.prepare(
      "UPDATE inventory_items SET image_url = NULL WHERE id = ?",
    ).run("inv-item-hakko-soldering-station");
    db.prepare(
      "UPDATE inventory_items SET image_url = '' WHERE id = ?",
    ).run("inv-item-prusa-mk4-3d-printer");
    db.prepare(
      "UPDATE inventory_items SET image_url = ? WHERE id = ?",
    ).run("/uploads/custom.png", "inv-item-digital-oscilloscope");

    migrateInventoryImages(db);
    migrateInventoryImages(db);

    expect(getInventoryItemById("inv-item-hakko-soldering-station")?.imageUrl).toBe(
      "/images/inventory/soldering-station.png",
    );
    expect(getInventoryItemById("inv-item-prusa-mk4-3d-printer")?.imageUrl).toBe(
      "/images/inventory/3d-printer.png",
    );
    expect(getInventoryItemById("inv-item-digital-oscilloscope")?.imageUrl).toBe(
      "/uploads/custom.png",
    );
  });

  it("adds the image_url column to legacy inventory tables before backfilling", () => {
    const legacy = new Database(":memory:");
    legacy.exec(`
      CREATE TABLE inventory_items (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );
      INSERT INTO inventory_items (id, name)
      VALUES ('legacy-1', 'Acoustic Guitar');
    `);
    migrateInventoryImages(legacy);
    const row = legacy
      .prepare("SELECT image_url FROM inventory_items WHERE id = 'legacy-1'")
      .get() as { image_url: string | null };
    expect(row.image_url).toBe("/images/inventory/acoustic-guitar.png");
    legacy.close();
  });
});

describe("inventory search and filtering", () => {
  it("supports ?q= full-text search across items and shelf labels", () => {
    const soldering = listInventory({ q: "soldering" });
    expect(soldering.items.map((item) => item.name)).toEqual(["Hakko Soldering Station"]);

    const music = listInventory({ q: "music" });
    expect(music.items).toHaveLength(5);
    expect(music.items.every((item) => item.name.length > 0)).toBe(true);

    const shelf = listInventory({ q: "Mudroom" });
    expect(shelf.items).toHaveLength(4);
    expect(shelf.items.every((item) => item.shelfLabel.startsWith("Mudroom"))).toBe(true);

    expect(listInventory({ q: "zzzz-not-found" }).items).toEqual([]);
  });

  it("supports ?category= slug filtering and combines with ?q=", () => {
    const filtered = listInventory({ category: "music-instruments" });
    expect(filtered.categories).toHaveLength(5);
    expect(filtered.items).toHaveLength(5);
    expect(filtered.items.every((item) => item.name !== "")).toBe(true);
    const musicCategoryId = listInventoryCategories().find(
      (category) => category.slug === "music-instruments",
    )?.id;
    expect(filtered.items.every((item) => item.categoryId === musicCategoryId)).toBe(true);

    const drill = listInventory({ category: "hardware-tools", q: "drill" });
    expect(drill.items.map((item) => item.name)).toEqual(["Cordless Drill Kit"]);

    const mismatch = listInventory({ category: "music-instruments", q: "drill" });
    expect(mismatch.items).toEqual([]);

    const unknown = listInventory({ category: "no-such-category" });
    expect(unknown.categories).toHaveLength(5);
    expect(unknown.items).toEqual([]);
  });
});

describe("inventory CRUD data layer", () => {
  it("creates, reads, updates, and deletes inventory categories", () => {
    const category = createInventoryCategory({
      name: "Garden Gear",
      description: "Tools for the courtyard beds",
      icon: "sprout",
      color: "#123456",
      sortOrder: 9,
    });
    expect(category.id).toBeTruthy();
    expect(category.slug).toBe("garden-gear");
    expect(category.sortOrder).toBe(9);

    const fetched = getInventoryCategoryById(category.id);
    expect(fetched).toMatchObject({
      id: category.id,
      name: "Garden Gear",
      description: "Tools for the courtyard beds",
      icon: "sprout",
      color: "#123456",
    });
    expect(getInventoryCategoryById("missing-category")).toBeNull();

    const updated = updateInventoryCategory(category.id, {
      name: "Garden Tools",
      description: "Updated description",
      icon: "shovel",
      color: "#abcdef",
      sortOrder: 2,
    });
    expect(updated).toMatchObject({
      id: category.id,
      name: "Garden Tools",
      description: "Updated description",
      icon: "shovel",
      color: "#abcdef",
      sortOrder: 2,
    });
    expect(updateInventoryCategory("missing-category", { name: "Nope" })).toBeNull();

    // Duplicate slugs are suffixed rather than colliding.
    const duplicate = createInventoryCategory({ name: "Garden Gear", slug: "garden-gear" });
    expect(duplicate.slug).toBe("garden-gear-2");

    expect(deleteInventoryCategory(category.id)).toBe(true);
    expect(getInventoryCategoryById(category.id)).toBeNull();
    expect(deleteInventoryCategory(category.id)).toBe(false);
  });

  it("creates, updates, deletes items and cascades items when a category is deleted", () => {
    const category = createInventoryCategory({ name: "Temporary Category" });
    const item = createInventoryItem({
      categoryId: category.id,
      name: "Temporary Tool",
      shelfLabel: "Shelf 1",
    });
    expect(item).toMatchObject({
      categoryId: category.id,
      name: "Temporary Tool",
      icon: "package",
      imageUrl: null,
      shelfLabel: "Shelf 1",
      slotOrder: 0,
      quantity: 1,
      status: "available",
      accessRole: "Open to all",
      roomId: null,
      linkedPostSlug: null,
    });
    expect(getInventoryItemById(item.id)?.name).toBe("Temporary Tool");

    const updated = updateInventoryItem(item.id, {
      name: "Updated Tool",
      shelfLabel: "Shelf 2",
      slotOrder: 3,
      quantity: 4,
      status: "in_use",
      accessRole: "Host approval",
      prerequisites: "Ask a host",
      setupNotes: "Return it clean",
      linkedPostSlug: "welcome-to-valley-of-the-commons",
      description: "A very useful tool",
    });
    expect(updated).toMatchObject({
      id: item.id,
      name: "Updated Tool",
      shelfLabel: "Shelf 2",
      slotOrder: 3,
      quantity: 4,
      status: "in_use",
      accessRole: "Host approval",
      prerequisites: "Ask a host",
      setupNotes: "Return it clean",
      linkedPostSlug: "welcome-to-valley-of-the-commons",
      description: "A very useful tool",
    });
    expect(updateInventoryItem("missing-item", { name: "Nope" })).toBeNull();

    expect(deleteInventoryCategory(category.id)).toBe(true);
    expect(getInventoryItemById(item.id)).toBeNull();

    const hwCategory = listInventoryCategories().find(
      (entry) => entry.slug === "hardware-tools",
    )!;
    const deletable = createInventoryItem({
      categoryId: hwCategory.id,
      name: "Deletable Item",
    });
    expect(deleteInventoryItem(deletable.id)).toBe(true);
    expect(deleteInventoryItem(deletable.id)).toBe(false);
  });
});

describe("inventory REST APIs and RBAC", () => {
  it("GET /api/inventory is public and supports q and category query params", async () => {
    const response = await inventoryGet(
      makeRequest("/api/inventory?category=music-instruments&q=guitar"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.categories).toHaveLength(5);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].name).toBe("Acoustic Guitar");

    const all = await inventoryGet(makeRequest("/api/inventory"));
    const allBody = await all.json();
    expect(allBody.categories).toHaveLength(5);
    expect(allBody.items).toHaveLength(26);
  });

  it("GET /api/inventory/categories and /items are public", async () => {
    const categoriesResponse = await inventoryCategoriesGet();
    expect(categoriesResponse.status).toBe(200);
    expect((await categoriesResponse.json()).categories).toHaveLength(5);

    const itemsResponse = await inventoryItemsGet(
      makeRequest("/api/inventory/items?categoryId=inv-cat-outdoor-trails"),
    );
    expect(itemsResponse.status).toBe(200);
    expect((await itemsResponse.json()).items).toHaveLength(5);

    const oneResponse = await inventoryItemGet(
      makeRequest("/api/inventory/items/inv-item-hakko-soldering-station"),
      routeContext("inv-item-hakko-soldering-station"),
    );
    expect(oneResponse.status).toBe(200);
    expect((await oneResponse.json()).item.name).toBe("Hakko Soldering Station");

    const missingResponse = await inventoryItemGet(
      makeRequest("/api/inventory/items/missing"),
      routeContext("missing"),
    );
    expect(missingResponse.status).toBe(404);
  });

  it("enforces 401 unauth, 403 member, and 201/200 host/admin on category create/update/delete", async () => {
    const payload = { name: "API Category", description: "Created over HTTP", sortOrder: 20 };

    const unauthCreate = await inventoryCategoriesPost(
      makeRequest("/api/inventory/categories", { method: "POST", body: payload }),
    );
    expect(unauthCreate.status).toBe(401);
    expect((await unauthCreate.json()).error).toBe("unauthenticated");

    const memberCreate = await inventoryCategoriesPost(
      makeRequest("/api/inventory/categories", {
        method: "POST",
        body: payload,
        cookie: cookieFor("member"),
      }),
    );
    expect(memberCreate.status).toBe(403);
    expect((await memberCreate.json()).error).toBe("forbidden");

    const hostCreate = await inventoryCategoriesPost(
      makeRequest("/api/inventory/categories", {
        method: "POST",
        body: payload,
        cookie: cookieFor("host"),
      }),
    );
    expect(hostCreate.status).toBe(201);
    const created = (await hostCreate.json()).category;
    expect(created.name).toBe("API Category");

    const adminCreate = await inventoryCategoriesPost(
      makeRequest("/api/inventory/categories", {
        method: "POST",
        body: { name: "Admin Category" },
        cookie: cookieFor("admin"),
      }),
    );
    expect(adminCreate.status).toBe(201);

    const patchedBody = { description: "Edited", sortOrder: 3 };
    const unauthPatch = await inventoryCategoryPatch(
      makeRequest(`/api/inventory/categories/${created.id}`, {
        method: "PATCH",
        body: patchedBody,
      }),
      routeContext(created.id),
    );
    expect(unauthPatch.status).toBe(401);

    const memberPatch = await inventoryCategoryPatch(
      makeRequest(`/api/inventory/categories/${created.id}`, {
        method: "PATCH",
        body: patchedBody,
        cookie: cookieFor("member"),
      }),
      routeContext(created.id),
    );
    expect(memberPatch.status).toBe(403);

    const hostPatch = await inventoryCategoryPatch(
      makeRequest(`/api/inventory/categories/${created.id}`, {
        method: "PATCH",
        body: { ...patchedBody, name: "API Category Edited" },
        cookie: cookieFor("host"),
      }),
      routeContext(created.id),
    );
    expect(hostPatch.status).toBe(200);
    const patched = (await hostPatch.json()).category;
    expect(patched.name).toBe("API Category Edited");
    expect(patched.description).toBe("Edited");
    expect(patched.sortOrder).toBe(3);

    const unauthDelete = await inventoryCategoryDelete(
      makeRequest(`/api/inventory/categories/${created.id}`, { method: "DELETE" }),
      routeContext(created.id),
    );
    expect(unauthDelete.status).toBe(401);

    const memberDelete = await inventoryCategoryDelete(
      makeRequest(`/api/inventory/categories/${created.id}`, {
        method: "DELETE",
        cookie: cookieFor("member"),
      }),
      routeContext(created.id),
    );
    expect(memberDelete.status).toBe(403);

    const hostDelete = await inventoryCategoryDelete(
      makeRequest(`/api/inventory/categories/${created.id}`, {
        method: "DELETE",
        cookie: cookieFor("host"),
      }),
      routeContext(created.id),
    );
    expect(hostDelete.status).toBe(200);
    expect((await hostDelete.json()).deleted).toBe(true);

    const secondDelete = await inventoryCategoryDelete(
      makeRequest(`/api/inventory/categories/${created.id}`, {
        method: "DELETE",
        cookie: cookieFor("host"),
      }),
      routeContext(created.id),
    );
    expect(secondDelete.status).toBe(404);
  });

  it("enforces RBAC on item create and delete", async () => {
    const categoryId = "inv-cat-hardware-tools";
    const payload = {
      categoryId,
      name: "API Test Tool",
      shelfLabel: "Test Shelf",
      quantity: 2,
      status: "available",
      accessRole: "Open to all",
    };

    const unauthCreate = await inventoryItemsPost(
      makeRequest("/api/inventory/items", { method: "POST", body: payload }),
    );
    expect(unauthCreate.status).toBe(401);

    const memberCreate = await inventoryItemsPost(
      makeRequest("/api/inventory/items", {
        method: "POST",
        body: payload,
        cookie: cookieFor("member"),
      }),
    );
    expect(memberCreate.status).toBe(403);

    const invalidCategory = await inventoryItemsPost(
      makeRequest("/api/inventory/items", {
        method: "POST",
        body: { ...payload, categoryId: "does-not-exist" },
        cookie: cookieFor("host"),
      }),
    );
    expect(invalidCategory.status).toBe(400);

    const invalidStatus = await inventoryItemsPost(
      makeRequest("/api/inventory/items", {
        method: "POST",
        body: { ...payload, status: "broken" },
        cookie: cookieFor("host"),
      }),
    );
    expect(invalidStatus.status).toBe(400);

    const hostCreate = await inventoryItemsPost(
      makeRequest("/api/inventory/items", {
        method: "POST",
        body: payload,
        cookie: cookieFor("host"),
      }),
    );
    expect(hostCreate.status).toBe(201);
    const created = (await hostCreate.json()).item;
    expect(created).toMatchObject({
      name: "API Test Tool",
      shelfLabel: "Test Shelf",
      quantity: 2,
      status: "available",
    });

    const adminCreate = await inventoryItemsPost(
      makeRequest("/api/inventory/items", {
        method: "POST",
        body: { categoryId: "music-instruments", name: "Admin Added Drum" },
        cookie: cookieFor("admin"),
      }),
    );
    expect(adminCreate.status).toBe(201);
    expect((await adminCreate.json()).item.categoryId).toBe("inv-cat-music-instruments");

    const unauthDelete = await inventoryItemDelete(
      makeRequest(`/api/inventory/items/${created.id}`, { method: "DELETE" }),
      routeContext(created.id),
    );
    expect(unauthDelete.status).toBe(401);

    const memberDelete = await inventoryItemDelete(
      makeRequest(`/api/inventory/items/${created.id}`, {
        method: "DELETE",
        cookie: cookieFor("member"),
      }),
      routeContext(created.id),
    );
    expect(memberDelete.status).toBe(403);

    const hostDelete = await inventoryItemDelete(
      makeRequest(`/api/inventory/items/${created.id}`, {
        method: "DELETE",
        cookie: cookieFor("host"),
      }),
      routeContext(created.id),
    );
    expect(hostDelete.status).toBe(200);
    expect((await hostDelete.json()).deleted).toBe(true);

    const missingDelete = await inventoryItemDelete(
      makeRequest(`/api/inventory/items/${created.id}`, {
        method: "DELETE",
        cookie: cookieFor("host"),
      }),
      routeContext(created.id),
    );
    expect(missingDelete.status).toBe(404);
  });

  it("rejects view-only members and allows editors, hosts, and admins to PATCH items", async () => {
    const itemId = "inv-item-acoustic-guitar";
    const pathName = `/api/inventory/items/${itemId}`;

    const unauthPatch = await inventoryItemPatch(
      makeRequest(pathName, { method: "PATCH", body: { status: "in_use" } }),
      routeContext(itemId),
    );
    expect(unauthPatch.status).toBe(401);

    // View-only members cannot update status either.
    const memberStatus = await inventoryItemPatch(
      makeRequest(pathName, {
        method: "PATCH",
        body: { status: "in_use" },
        cookie: cookieFor("member"),
      }),
      routeContext(itemId),
    );
    expect(memberStatus.status).toBe(403);
    expect((await memberStatus.json()).error).toBe("forbidden");
    expect(getInventoryItemById(itemId)?.status).toBe("available");

    // Member cannot edit any other field, alone or alongside status.
    const memberName = await inventoryItemPatch(
      makeRequest(pathName, {
        method: "PATCH",
        body: { name: "Hacked Guitar" },
        cookie: cookieFor("member"),
      }),
      routeContext(itemId),
    );
    expect(memberName.status).toBe(403);
    expect((await memberName.json()).error).toBe("forbidden");

    const memberMixed = await inventoryItemPatch(
      makeRequest(pathName, {
        method: "PATCH",
        body: { status: "available", shelfLabel: "Nowhere" },
        cookie: cookieFor("member"),
      }),
      routeContext(itemId),
    );
    expect(memberMixed.status).toBe(403);
    expect(getInventoryItemById(itemId)?.name).toBe("Acoustic Guitar");
    expect(getInventoryItemById(itemId)?.shelfLabel).toBe("Main Hall · Instrument Rack");

    // Host validation still reports 400 for an invalid status.
    const hostInvalidStatus = await inventoryItemPatch(
      makeRequest(pathName, {
        method: "PATCH",
        body: { status: "smashed" },
        cookie: cookieFor("host"),
      }),
      routeContext(itemId),
    );
    expect(hostInvalidStatus.status).toBe(400);

    // Host can edit any field.
    const hostPatch = await inventoryItemPatch(
      makeRequest(pathName, {
        method: "PATCH",
        body: {
          name: "Traveller Acoustic Guitar",
          shelfLabel: "Main Hall · Instrument Rack B",
          quantity: 3,
          status: "maintenance",
          accessRole: "Host approval (@av-stewards)",
          prerequisites: "Ask @av-stewards",
          setupNotes: "Restring after use",
          description: "Updated description",
          slotOrder: 7,
          linkedPostSlug: "what-to-pack-for-alpine-summer",
        },
        cookie: cookieFor("host"),
      }),
      routeContext(itemId),
    );
    expect(hostPatch.status).toBe(200);
    expect((await hostPatch.json()).item).toMatchObject({
      id: itemId,
      name: "Traveller Acoustic Guitar",
      shelfLabel: "Main Hall · Instrument Rack B",
      quantity: 3,
      status: "maintenance",
      accessRole: "Host approval (@av-stewards)",
      prerequisites: "Ask @av-stewards",
      setupNotes: "Restring after use",
      description: "Updated description",
      slotOrder: 7,
      linkedPostSlug: "what-to-pack-for-alpine-summer",
    });

    // Admin can also edit any field.
    const adminPatch = await inventoryItemPatch(
      makeRequest(pathName, {
        method: "PATCH",
        body: { status: "available", quantity: 2 },
        cookie: cookieFor("admin"),
      }),
      routeContext(itemId),
    );
    expect(adminPatch.status).toBe(200);
    expect((await adminPatch.json()).item).toMatchObject({ status: "available", quantity: 2 });

    // Validation and 404s.
    const invalidQuantity = await inventoryItemPatch(
      makeRequest(pathName, {
        method: "PATCH",
        body: { quantity: -2 },
        cookie: cookieFor("host"),
      }),
      routeContext(itemId),
    );
    expect(invalidQuantity.status).toBe(400);

    const noFields = await inventoryItemPatch(
      makeRequest(pathName, {
        method: "PATCH",
        body: {},
        cookie: cookieFor("host"),
      }),
      routeContext(itemId),
    );
    expect(noFields.status).toBe(400);

    const hostMissing = await inventoryItemPatch(
      makeRequest("/api/inventory/items/missing-item", {
        method: "PATCH",
        body: { name: "Whatever" },
        cookie: cookieFor("host"),
      }),
      routeContext("missing-item"),
    );
    expect(hostMissing.status).toBe(404);

    const memberMissing = await inventoryItemPatch(
      makeRequest("/api/inventory/items/missing-item", {
        method: "PATCH",
        body: { status: "in_use" },
        cookie: cookieFor("member"),
      }),
      routeContext("missing-item"),
    );
    expect(memberMissing.status).toBe(403);
    expect((await memberMissing.json()).error).toBe("forbidden");
  });
});

describe("formatInventoryForChat and deterministic inventory answers", () => {
  it("formats all categories, shelves, quantities, statuses, and access roles", () => {
    const text = formatInventoryForChat();
    for (const categoryName of [
      "Hardware & Tools",
      "Music Instruments",
      "Kitchen & Coffee",
      "Audio & AV Gear",
      "Outdoor & Trails",
    ]) {
      expect(text).toContain(categoryName);
    }
    expect(text).toContain("Hakko Soldering Station");
    expect(text).toContain("shelf: Workbench · Top Shelf");
    expect(text).toContain("shelf: Main Hall · Instrument Rack");
    expect(text).toContain("shelf: Studio Corner Shelf");
    expect(text).toContain("shelf: Coffee Bar · Counter");
    expect(text).toContain("shelf: AV Cabinet · Shelf A");
    expect(text).toContain("shelf: Mudroom · Gear Wall");
    expect(text).toContain("qty: 2");
    expect(text).toContain("status: in_use");
    expect(text).toContain("status: maintenance");
    expect(text).toContain("access: Steward intro (@workshop-stewards)");
    expect(text).toContain("access: Host approval (@av-stewards)");
    expect(text).toContain("access: Open to all");
    expect(text).toContain("linkedPostSlug: workshops-hardware-and-tools");
    expect(text).toContain("linkedPostSlug: espresso-machine-coffee-bar");

    const itemLines = text.split("\n").filter((line) => line.startsWith("- "));
    expect(itemLines).toHaveLength(26);
  });

  it("answers category and shelf-location questions deterministically", () => {
    const category = findInventoryAnswer("What music instruments do we have?");
    expect(category).not.toBeNull();
    expect(category?.answer).toContain("Music Instruments");
    expect(category?.answer).toContain("Acoustic Guitar");
    expect(category?.answer).toContain("61-Key MIDI Keyboard");
    expect(category?.answer).toContain("Main Hall · Instrument Rack");
    expect(category?.answer).toContain("Studio Corner Shelf");
    expect(category?.answer).toContain("Open to all");
    expect(category?.answer).toContain("Host approval (@av-stewards)");
    expect(category?.linkedPostSlugs).toContain("main-hall-and-gatherings");

    const item = findInventoryAnswer("Where is the soldering station?");
    expect(item).not.toBeNull();
    expect(item?.answer).toContain("Hakko Soldering Station");
    expect(item?.answer).toContain("Hardware & Tools");
    expect(item?.answer).toContain("Workbench · Top Shelf");
    expect(item?.answer).toContain("Steward intro (@workshop-stewards)");
    expect(item?.answer).toContain("Convivial Tech & Hardware Workshop");
    expect(item?.linkedPostSlugs).toContain("workshops-hardware-and-tools");

    expect(findInventoryAnswer("Who won the 2022 World Cup?")).toBeNull();
  });

  it("injects the inventory catalog into the grounded system prompt", () => {
    const prompt = buildGroundedSystemPrompt(
      "Valley of the Commons facts.",
      [],
      "text",
      "",
      formatInventoryForChat(),
    );
    expect(prompt).toContain("INVENTORY CATALOG");
    expect(prompt).toContain("Hakko Soldering Station");
    expect(prompt).toContain("Workbench · Top Shelf");
    expect(prompt).toContain("Host approval (@av-stewards)");
    expect(prompt).toContain("Never invent addresses");
  });
});

describe("AI chat inventory integration", () => {
  function chatRequest(message: string, cookie?: string): NextRequest {
    return makeRequest("/api/chat", {
      method: "POST",
      body: { message },
      cookie,
    });
  }

  it("answers inventory questions in deterministic fallback mode", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    const musicResponse = await chatPost(
      chatRequest("What music instruments do we have?", cookieFor("member")),
    );
    expect(musicResponse.status).toBe(200);
    const music = await musicResponse.json();
    expect(music.mode).toBe("fallback");
    expect(music.grounded).toBe(true);
    expect(music.answer).toContain("Music Instruments");
    expect(music.answer).toContain("Acoustic Guitar");
    expect(music.answer).toContain("61-Key MIDI Keyboard");
    expect(music.answer).toContain("Main Hall · Instrument Rack");
    expect(music.answer).toContain("Studio Corner Shelf");
    expect(music.answer).toContain("Host approval (@av-stewards)");
    expect(music.sources).toContainEqual(
      expect.objectContaining({ slug: "main-hall-and-gatherings", kind: "wiki" }),
    );

    const solderingResponse = await chatPost(
      chatRequest("Where is the soldering station?", cookieFor("member")),
    );
    const soldering = await solderingResponse.json();
    expect(soldering.mode).toBe("fallback");
    expect(soldering.grounded).toBe(true);
    expect(soldering.answer).toContain("Hakko Soldering Station");
    expect(soldering.answer).toContain("Workbench · Top Shelf");
    expect(soldering.answer).toContain("Steward intro (@workshop-stewards)");
    expect(soldering.answer).toContain("Quantity: 2");
    expect(soldering.sources).toContainEqual(
      expect.objectContaining({ slug: "workshops-hardware-and-tools", kind: "wiki" }),
    );
  });

  it("includes the inventory catalog in the LLM system prompt and accepts its grounded answer", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-inventory-key");
    let groqInit: RequestInit | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith("https://api.groq.com/openai/v1/chat/completions")) {
          groqInit = init;
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      answer:
                        "We have an Acoustic Guitar, a 61-Key MIDI Keyboard, and a Cajón Drum on the Main Hall · Instrument Rack, plus a Studio Condenser Mic and Audio Interface 2i2 on the Studio Corner Shelf. Access is open to all except the studio gear, which needs Host approval (@av-stewards).",
                      grounded: true,
                      citedSlugs: ["main-hall-and-gatherings"],
                      citedWebsite: false,
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error("offline");
      }),
    );

    const response = await chatPost(
      chatRequest("What music instruments do we have?", cookieFor("member")),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mode).toBe("groq");
    expect(body.grounded).toBe(true);
    expect(body.answer).toContain("Main Hall · Instrument Rack");
    expect(body.sources).toContainEqual(
      expect.objectContaining({ slug: "main-hall-and-gatherings", kind: "wiki" }),
    );

    const payload = JSON.parse(String(groqInit?.body)) as {
      messages: Array<{ role: string; content: string }>;
    };
    const systemPrompt = payload.messages[0]?.content ?? "";
    expect(payload.messages[0]?.role).toBe("system");
    expect(systemPrompt).toContain("INVENTORY CATALOG");
    expect(systemPrompt).toContain("Music Instruments");
    expect(systemPrompt).toContain("Hakko Soldering Station");
    expect(systemPrompt).toContain("Main Hall · Instrument Rack");
    expect(systemPrompt).toContain("Host approval (@av-stewards)");
    expect(systemPrompt).toContain("main-hall-and-gatherings");
  });

  it("overrides an LLM refusal for an inventory question with the deterministic grounded answer", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-inventory-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith("https://api.groq.com/")) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      answer: "I don't know.",
                      grounded: false,
                      citedSlugs: [],
                      citedWebsite: false,
                      citedUrls: [],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error("offline");
      }),
    );

    const response = await chatPost(
      chatRequest("Where is the soldering station?", cookieFor("member")),
    );
    const body = await response.json();
    expect(body.mode).toBe("groq");
    expect(body.grounded).toBe(true);
    expect(body.answer).toContain("Hakko Soldering Station");
    expect(body.answer).toContain("Workbench · Top Shelf");
    expect(body.answer).toContain("Steward intro (@workshop-stewards)");
  });
});
