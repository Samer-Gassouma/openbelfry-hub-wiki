import { randomUUID } from "node:crypto";

import { getDb, getRoom } from "./db";
import {
  deleteTableRowFromPg,
  isPostgresEnabled,
  syncTableRowById,
} from "./pg";

export type InventoryStatus = "available" | "in_use" | "maintenance";

export const INVENTORY_STATUSES: readonly InventoryStatus[] = [
  "available",
  "in_use",
  "maintenance",
] as const;

export function isInventoryStatus(value: unknown): value is InventoryStatus {
  return (
    typeof value === "string" && (INVENTORY_STATUSES as readonly string[]).includes(value)
  );
}

export interface InventoryCategory {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryItem {
  id: string;
  categoryId: string;
  roomId: string | null;
  name: string;
  icon: string;
  imageUrl: string | null;
  shelfLabel: string;
  slotOrder: number;
  quantity: number;
  status: InventoryStatus;
  accessRole: string;
  prerequisites: string;
  setupNotes: string;
  linkedPostSlug: string | null;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryCategoryInput {
  id?: string;
  slug?: string;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  sortOrder?: number;
}

export interface InventoryCategoryPatch {
  slug?: string;
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  sortOrder?: number;
}

export interface InventoryItemInput {
  id?: string;
  categoryId: string;
  roomId?: string | null;
  name: string;
  icon?: string;
  imageUrl?: string | null;
  shelfLabel?: string;
  slotOrder?: number;
  quantity?: number;
  status?: InventoryStatus;
  accessRole?: string;
  prerequisites?: string;
  setupNotes?: string;
  linkedPostSlug?: string | null;
  description?: string;
}

export interface InventoryItemPatch {
  categoryId?: string;
  roomId?: string | null;
  name?: string;
  icon?: string;
  imageUrl?: string | null;
  shelfLabel?: string;
  slotOrder?: number;
  quantity?: number;
  status?: InventoryStatus;
  accessRole?: string;
  prerequisites?: string;
  setupNotes?: string;
  linkedPostSlug?: string | null;
  description?: string;
}

export interface InventoryListResult {
  categories: InventoryCategory[];
  items: InventoryItem[];
}

type Db = ReturnType<typeof getDb>;

type InventoryCategoryRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

type InventoryItemRow = {
  id: string;
  category_id: string;
  room_id: string | null;
  name: string;
  icon: string;
  image_url: string | null;
  shelf_label: string;
  slot_order: number;
  quantity: number;
  status: string;
  access_role: string;
  prerequisites: string;
  setup_notes: string;
  linked_post_slug: string | null;
  description: string;
  created_at: string;
  updated_at: string;
};

const ensuredDatabases = new WeakSet<object>();

function nowIso(): string {
  return new Date().toISOString();
}

function mapCategory(row: InventoryCategoryRow): InventoryCategory {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description ?? "",
    icon: row.icon || "box",
    color: row.color || "#d97706",
    sortOrder: row.sort_order ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapItem(row: InventoryItemRow): InventoryItem {
  return {
    id: row.id,
    categoryId: row.category_id,
    roomId: row.room_id ?? null,
    name: row.name,
    icon: row.icon || "package",
    imageUrl: row.image_url ?? null,
    shelfLabel: row.shelf_label ?? "",
    slotOrder: row.slot_order ?? 0,
    quantity: row.quantity ?? 0,
    status: isInventoryStatus(row.status) ? row.status : "available",
    accessRole: row.access_role ?? "",
    prerequisites: row.prerequisites ?? "",
    setupNotes: row.setup_notes ?? "",
    linkedPostSlug: row.linked_post_slug ?? null,
    description: row.description ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "item";
}

function uniqueCategorySlug(db: Db, base: string, excludeId?: string): string {
  const cleaned = slugify(base);
  let candidate = cleaned;
  let suffix = 2;
  for (;;) {
    const row = db
      .prepare("SELECT id FROM inventory_categories WHERE slug = ?")
      .get(candidate) as { id: string } | undefined;
    if (!row || row.id === excludeId) return candidate;
    candidate = `${cleaned}-${suffix}`;
    suffix += 1;
  }
}

/* --------------------------------------------------------------------------
   Seed data — Valley of the Commons inventory across the five hub categories
   -------------------------------------------------------------------------- */

type SeedItem = Omit<InventoryItem, "categoryId" | "createdAt" | "updatedAt">;

interface SeedCategory {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  sortOrder: number;
  items: SeedItem[];
}

/** No starter inventory seed content: the wiki starts without fabricated inventory. */
export const INVENTORY_ITEM_IMAGE_URLS: Record<string, string> = {};

function buildSeedCategories(): SeedCategory[] {
  return [];
}

function seedInventory(db: Db): void {
  const now = nowIso();
  const seedCategories = buildSeedCategories();

  const insertCategory = db.prepare(
    `INSERT INTO inventory_categories
      (id, slug, name, description, icon, color, sort_order, created_at, updated_at)
     VALUES (@id, @slug, @name, @description, @icon, @color, @sortOrder, @createdAt, @updatedAt)`,
  );
  const insertItem = db.prepare(
    `INSERT INTO inventory_items (
      id, category_id, room_id, name, icon, image_url, shelf_label, slot_order,
      quantity, status, access_role, prerequisites, setup_notes, linked_post_slug,
      description, created_at, updated_at
    ) VALUES (
      @id, @categoryId, @roomId, @name, @icon, @imageUrl, @shelfLabel, @slotOrder,
      @quantity, @status, @accessRole, @prerequisites, @setupNotes, @linkedPostSlug,
      @description, @createdAt, @updatedAt
    )`,
  );

  const seed = db.transaction(() => {
    for (const category of seedCategories) {
      insertCategory.run({
        id: category.id,
        slug: category.slug,
        name: category.name,
        description: category.description,
        icon: category.icon,
        color: category.color,
        sortOrder: category.sortOrder,
        createdAt: now,
        updatedAt: now,
      });
      for (const entry of category.items) {
        insertItem.run({
          ...entry,
          categoryId: category.id,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  });
  seed();
}

/**
 * Ensures inventory_items.image_url exists and backfills seeded item artwork for
 * rows that don't have an image yet. Custom image URLs are never overwritten.
 */
export function migrateInventoryImages(db: Db): void {
  const columns = db.prepare("PRAGMA table_info(inventory_items)").all() as {
    name: string;
  }[];
  if (!columns.some((column) => column.name === "image_url")) {
    db.exec("ALTER TABLE inventory_items ADD COLUMN image_url TEXT");
  }

  const update = db.prepare(
    `UPDATE inventory_items
        SET image_url = ?
      WHERE name = ?
        AND (image_url IS NULL OR trim(image_url) = '')`,
  );
  const migrate = db.transaction(() => {
    for (const [name, imageUrl] of Object.entries(INVENTORY_ITEM_IMAGE_URLS)) {
      update.run(imageUrl, name);
    }
  });
  migrate();
}

/** Lazily and idempotently creates the inventory tables and seeds starter data. */
export function ensureInventoryTables(db: Db): Db {
  if (ensuredDatabases.has(db)) return db;

  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory_categories (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT 'box',
      color TEXT NOT NULL DEFAULT '#d97706',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_items (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL REFERENCES inventory_categories(id) ON DELETE CASCADE,
      room_id TEXT,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'package',
      image_url TEXT,
      shelf_label TEXT NOT NULL DEFAULT '',
      slot_order INTEGER NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 0),
      status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'in_use', 'maintenance')),
      access_role TEXT NOT NULL DEFAULT 'Open to all',
      prerequisites TEXT NOT NULL DEFAULT '',
      setup_notes TEXT NOT NULL DEFAULT '',
      linked_post_slug TEXT,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_inventory_items_category ON inventory_items(category_id);
    CREATE INDEX IF NOT EXISTS idx_inventory_items_shelf ON inventory_items(shelf_label);
    CREATE INDEX IF NOT EXISTS idx_inventory_items_status ON inventory_items(status);
  `);

  migrateInventoryImages(db);

  const existingCount = (
    db.prepare("SELECT COUNT(*) AS count FROM inventory_categories").get() as { count: number }
  ).count;
  if (existingCount === 0) {
    seedInventory(db);
  }

  ensuredDatabases.add(db);
  return db;
}

/* --------------------------------------------------------------------------
   Categories CRUD
   -------------------------------------------------------------------------- */

export function listInventoryCategories(): InventoryCategory[] {
  const db = ensureInventoryTables(getDb());
  const rows = db
    .prepare("SELECT * FROM inventory_categories ORDER BY sort_order ASC, name ASC")
    .all() as InventoryCategoryRow[];
  return rows.map(mapCategory);
}

export function getInventoryCategoryById(id: string): InventoryCategory | null {
  const db = ensureInventoryTables(getDb());
  const row = db
    .prepare("SELECT * FROM inventory_categories WHERE id = ?")
    .get(id) as InventoryCategoryRow | undefined;
  return row ? mapCategory(row) : null;
}

export function createInventoryCategory(
  input: InventoryCategoryInput,
): InventoryCategory {
  const db = ensureInventoryTables(getDb());
  const now = nowIso();
  const name = input.name.trim() || "Untitled Category";
  const slugBase = input.slug?.trim() ? input.slug : name;
  const category: InventoryCategory = {
    id: input.id?.trim() || `inv-cat-${randomUUID()}`,
    slug: uniqueCategorySlug(db, slugBase),
    name,
    description: input.description?.trim() ?? "",
    icon: input.icon?.trim() || "box",
    color: input.color?.trim() || "#d97706",
    sortOrder: input.sortOrder ?? 0,
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO inventory_categories
      (id, slug, name, description, icon, color, sort_order, created_at, updated_at)
     VALUES (@id, @slug, @name, @description, @icon, @color, @sortOrder, @createdAt, @updatedAt)`,
  ).run(category);
  syncTableRowById(db, "inventory_categories", category.id);

  return category;
}

export function updateInventoryCategory(
  id: string,
  patch: InventoryCategoryPatch,
): InventoryCategory | null {
  const db = ensureInventoryTables(getDb());
  const existing = getInventoryCategoryById(id);
  if (!existing) return null;

  const name =
    patch.name !== undefined && patch.name.trim() ? patch.name.trim() : existing.name;
  const slugRequest =
    patch.slug !== undefined && patch.slug.trim() ? slugify(patch.slug) : existing.slug;
  const slug =
    slugRequest !== existing.slug
      ? uniqueCategorySlug(db, slugRequest, existing.id)
      : existing.slug;

  const next: InventoryCategory = {
    ...existing,
    name,
    slug,
    description:
      patch.description !== undefined ? patch.description.trim() : existing.description,
    icon: patch.icon !== undefined && patch.icon.trim() ? patch.icon.trim() : existing.icon,
    color: patch.color !== undefined && patch.color.trim() ? patch.color.trim() : existing.color,
    sortOrder: patch.sortOrder !== undefined ? patch.sortOrder : existing.sortOrder,
    updatedAt: nowIso(),
  };

  db.prepare(
    `UPDATE inventory_categories SET
      slug = @slug, name = @name, description = @description, icon = @icon,
      color = @color, sort_order = @sortOrder, updated_at = @updatedAt
     WHERE id = @id`,
  ).run(next);
  syncTableRowById(db, "inventory_categories", next.id);

  return next;
}

export function deleteInventoryCategory(id: string): boolean {
  const db = ensureInventoryTables(getDb());
  const existing = db
    .prepare("SELECT id FROM inventory_categories WHERE id = ?")
    .get(id) as { id: string } | undefined;
  if (!existing) return false;

  const itemRows = db
    .prepare("SELECT id FROM inventory_items WHERE category_id = ?")
    .all(id) as Array<{ id: string }>;
  const remove = db.transaction(() => {
    db.prepare("DELETE FROM inventory_items WHERE category_id = ?").run(id);
    db.prepare("DELETE FROM inventory_categories WHERE id = ?").run(id);
  });
  remove();
  if (isPostgresEnabled()) {
    for (const row of itemRows) {
      deleteTableRowFromPg("inventory_items", row.id);
    }
    deleteTableRowFromPg("inventory_categories", id);
  }
  return true;
}

/* --------------------------------------------------------------------------
   Items CRUD & queries
   -------------------------------------------------------------------------- */

function itemMatchesQuery(
  item: InventoryItem,
  category: InventoryCategory | undefined,
  needle: string,
): boolean {
  const haystack = [
    item.name,
    item.shelfLabel,
    item.accessRole,
    item.prerequisites,
    item.setupNotes,
    item.description,
    item.linkedPostSlug ?? "",
    item.roomId ?? "",
    item.status,
    category?.name ?? "",
    category?.slug ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export function listInventoryItems(options: {
  q?: string;
  categoryId?: string;
} = {}): InventoryItem[] {
  const db = ensureInventoryTables(getDb());
  const rows = options.categoryId
    ? (db
        .prepare(
          `SELECT i.* FROM inventory_items i
           JOIN inventory_categories c ON c.id = i.category_id
           WHERE i.category_id = ?
           ORDER BY c.sort_order ASC, i.slot_order ASC, i.name ASC`,
        )
        .all(options.categoryId) as InventoryItemRow[])
    : (db
        .prepare(
          `SELECT i.* FROM inventory_items i
           JOIN inventory_categories c ON c.id = i.category_id
           ORDER BY c.sort_order ASC, i.slot_order ASC, i.name ASC`,
        )
        .all() as InventoryItemRow[]);

  const items = rows.map(mapItem);
  const needle = options.q?.trim().toLowerCase();
  if (!needle) return items;

  const categories = listInventoryCategories();
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  return items.filter((item) =>
    itemMatchesQuery(item, categoryById.get(item.categoryId), needle),
  );
}

export function getInventoryItemById(id: string): InventoryItem | null {
  const db = ensureInventoryTables(getDb());
  const row = db
    .prepare("SELECT * FROM inventory_items WHERE id = ?")
    .get(id) as InventoryItemRow | undefined;
  return row ? mapItem(row) : null;
}

export function createInventoryItem(input: InventoryItemInput): InventoryItem {
  const db = ensureInventoryTables(getDb());
  const now = nowIso();
  const quantity =
    input.quantity === undefined ? 1 : Math.max(0, Math.floor(Number(input.quantity) || 0));
  const item: InventoryItem = {
    id: input.id?.trim() || `inv-item-${randomUUID()}`,
    categoryId: input.categoryId,
    roomId: input.roomId?.trim() || null,
    name: input.name.trim() || "Untitled Item",
    icon: input.icon?.trim() || "package",
    imageUrl: input.imageUrl?.trim() || null,
    shelfLabel: input.shelfLabel?.trim() ?? "",
    slotOrder: input.slotOrder ?? 0,
    quantity,
    status: isInventoryStatus(input.status) ? input.status : "available",
    accessRole: input.accessRole?.trim() || "Open to all",
    prerequisites: input.prerequisites?.trim() ?? "",
    setupNotes: input.setupNotes?.trim() ?? "",
    linkedPostSlug: input.linkedPostSlug?.trim() || null,
    description: input.description?.trim() ?? "",
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO inventory_items (
      id, category_id, room_id, name, icon, image_url, shelf_label, slot_order,
      quantity, status, access_role, prerequisites, setup_notes, linked_post_slug,
      description, created_at, updated_at
    ) VALUES (
      @id, @categoryId, @roomId, @name, @icon, @imageUrl, @shelfLabel, @slotOrder,
      @quantity, @status, @accessRole, @prerequisites, @setupNotes, @linkedPostSlug,
      @description, @createdAt, @updatedAt
    )`,
  ).run(item);
  syncTableRowById(db, "inventory_items", item.id);

  return item;
}

export function updateInventoryItem(
  id: string,
  patch: InventoryItemPatch,
): InventoryItem | null {
  const db = ensureInventoryTables(getDb());
  const existing = getInventoryItemById(id);
  if (!existing) return null;

  const quantity =
    patch.quantity !== undefined
      ? Math.max(0, Math.floor(Number(patch.quantity) || 0))
      : existing.quantity;

  const next: InventoryItem = {
    ...existing,
    categoryId:
      patch.categoryId !== undefined && patch.categoryId.trim()
        ? patch.categoryId.trim()
        : existing.categoryId,
    roomId: patch.roomId !== undefined ? patch.roomId?.trim() || null : existing.roomId,
    name: patch.name !== undefined && patch.name.trim() ? patch.name.trim() : existing.name,
    icon: patch.icon !== undefined && patch.icon.trim() ? patch.icon.trim() : existing.icon,
    imageUrl: patch.imageUrl !== undefined ? patch.imageUrl?.trim() || null : existing.imageUrl,
    shelfLabel:
      patch.shelfLabel !== undefined ? patch.shelfLabel.trim() : existing.shelfLabel,
    slotOrder: patch.slotOrder !== undefined ? patch.slotOrder : existing.slotOrder,
    quantity,
    status: patch.status !== undefined && isInventoryStatus(patch.status)
      ? patch.status
      : existing.status,
    accessRole:
      patch.accessRole !== undefined && patch.accessRole.trim()
        ? patch.accessRole.trim()
        : existing.accessRole,
    prerequisites:
      patch.prerequisites !== undefined ? patch.prerequisites.trim() : existing.prerequisites,
    setupNotes: patch.setupNotes !== undefined ? patch.setupNotes.trim() : existing.setupNotes,
    linkedPostSlug:
      patch.linkedPostSlug !== undefined
        ? patch.linkedPostSlug?.trim() || null
        : existing.linkedPostSlug,
    description: patch.description !== undefined ? patch.description.trim() : existing.description,
    updatedAt: nowIso(),
  };

  db.prepare(
    `UPDATE inventory_items SET
      category_id = @categoryId, room_id = @roomId, name = @name, icon = @icon,
      image_url = @imageUrl, shelf_label = @shelfLabel, slot_order = @slotOrder,
      quantity = @quantity, status = @status, access_role = @accessRole,
      prerequisites = @prerequisites, setup_notes = @setupNotes,
      linked_post_slug = @linkedPostSlug, description = @description,
      updated_at = @updatedAt
     WHERE id = @id`,
  ).run(next);
  syncTableRowById(db, "inventory_items", next.id);

  return next;
}

export function deleteInventoryItem(id: string): boolean {
  const db = ensureInventoryTables(getDb());
  const result = db.prepare("DELETE FROM inventory_items WHERE id = ?").run(id);
  if (result.changes > 0 && isPostgresEnabled()) {
    deleteTableRowFromPg("inventory_items", id);
  }
  return result.changes > 0;
}

export function listInventory(options: {
  q?: string;
  category?: string;
} = {}): InventoryListResult {
  const categories = listInventoryCategories();
  const categoryFilter = options.category?.trim().toLowerCase();

  if (!categoryFilter) {
    return { categories, items: listInventoryItems({ q: options.q }) };
  }

  const matched = categories.find(
    (category) =>
      category.slug.toLowerCase() === categoryFilter ||
      category.id.toLowerCase() === categoryFilter,
  );
  if (!matched) {
    return { categories, items: [] };
  }
  return {
    categories,
    items: listInventoryItems({ q: options.q, categoryId: matched.id }),
  };
}

/* --------------------------------------------------------------------------
   Chat grounding helpers
   -------------------------------------------------------------------------- */

function formatRoomLabel(roomId: string | null): string {
  if (!roomId) return "";
  const room = getRoom(roomId);
  if (!room) return `room: ${roomId}`;
  return `${room.name} (${room.id})`;
}

/**
 * Compact plain-text summary of the full inventory catalog (categories, items,
 * shelf locations, quantities, statuses, access roles, prerequisites, setup
 * notes, and linked wiki posts) for the AI chat prompt.
 */
export function formatInventoryForChat(): string {
  const { categories, items } = listInventory();
  const lines: string[] = ["INVENTORY CATALOG — Valley of the Commons shared gear:"];

  for (const category of categories) {
    const categoryItems = items.filter((item) => item.categoryId === category.id);
    const roomLabels = Array.from(
      new Set(
        categoryItems
          .map((item) => formatRoomLabel(item.roomId))
          .filter((label) => label.length > 0),
      ),
    );
    lines.push("");
    lines.push(
      `## ${category.name} (slug: ${category.slug}; categoryId: ${category.id}${roomLabels.length > 0 ? `; room: ${roomLabels.join(", ")}` : ""})`,
    );
    if (category.description) lines.push(`Category: ${category.description}`);
    if (categoryItems.length === 0) {
      lines.push("- (no items)");
      continue;
    }
    for (const item of categoryItems) {
      const bits = [
        `- ${item.name}`,
        `shelf: ${item.shelfLabel || "unassigned"}`,
        `qty: ${item.quantity}`,
        `status: ${item.status}`,
        `access: ${item.accessRole || "unspecified"}`,
      ];
      if (item.prerequisites) bits.push(`prerequisites: ${item.prerequisites}`);
      if (item.setupNotes) bits.push(`setup: ${item.setupNotes}`);
      if (item.description) bits.push(`description: ${item.description}`);
      if (item.linkedPostSlug) bits.push(`linkedPostSlug: ${item.linkedPostSlug}`);
      lines.push(bits.join(" | "));
    }
  }

  return lines.join("\n");
}

export interface InventoryFallbackAnswer {
  answer: string;
  linkedPostSlugs: string[];
}

const INVENTORY_STOP_WORDS = new Set([
  "a", "about", "all", "an", "and", "any", "are", "as", "at", "be", "been", "before",
  "after", "but", "by", "can", "could", "did", "do", "does", "each", "every", "explain",
  "find", "for", "from", "get", "got", "had", "has", "have", "here", "how", "i", "if",
  "in", "into", "is", "it", "its", "just", "like", "many", "may", "me", "might", "more",
  "most", "much", "must", "my", "need", "no", "not", "of", "on", "only", "or", "other",
  "our", "over", "please", "question", "questions", "shall", "should", "so", "some",
  "such", "tell", "than", "that", "the", "their", "them", "then", "there", "these",
  "they", "this", "those", "to", "us", "use", "used", "using", "want", "was", "we",
  "were", "what", "when", "where", "which", "who", "why", "will", "with", "would",
  "you", "your", "available", "status", "located", "location", "keep", "kept",
]);

function normalizeToken(token: string): string {
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

function inventoryTokens(text: string): string[] {
  const rawTokens = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(/\s+/);
  const tokens: string[] = [];
  for (const raw of rawTokens) {
    if (raw.length < 2 || INVENTORY_STOP_WORDS.has(raw)) continue;
    const normalized = normalizeToken(raw);
    if (normalized.length < 2 || INVENTORY_STOP_WORDS.has(normalized)) continue;
    tokens.push(normalized);
  }
  return tokens;
}

function overlapScore(queryTokens: Set<string>, text: string): number {
  let shared = 0;
  for (const token of new Set(inventoryTokens(text))) {
    if (queryTokens.has(token)) shared += 1;
  }
  return shared;
}

function describeInventoryItem(
  item: InventoryItem,
  category: InventoryCategory | undefined,
): string {
  const roomLabel = item.roomId ? getRoom(item.roomId)?.name : null;
  const parts: string[] = [];
  const categoryName = category ? ` in ${category.name}` : "";
  const roomText = roomLabel ? ` in the ${roomLabel}` : "";
  const shelfText = item.shelfLabel ? ` on the ${item.shelfLabel}` : "";
  parts.push(
    `${item.name}${categoryName} is${shelfText}${roomText}. Quantity: ${item.quantity}. Status: ${item.status}. Access: ${item.accessRole || "unspecified"}.`,
  );
  if (item.prerequisites) parts.push(`Prerequisites: ${item.prerequisites}`);
  if (item.setupNotes) parts.push(`Setup notes: ${item.setupNotes}`);
  if (item.description) parts.push(item.description);
  return parts.join(" ");
}

function describeInventoryCategory(
  category: InventoryCategory,
  items: InventoryItem[],
): string {
  if (items.length === 0) {
    return `${category.name} currently has no items listed.`;
  }
  const summaries = items.map((item) => {
    const roomLabel = item.roomId ? getRoom(item.roomId)?.name : null;
    const roomText = roomLabel ? ` (${roomLabel})` : "";
    return `${item.name} — ${item.shelfLabel || "unassigned shelf"}${roomText}; qty ${item.quantity}; status ${item.status}; access: ${item.accessRole || "unspecified"}`;
  });
  const intro = category.description ? ` (${category.description})` : "";
  return `${category.name}${intro} has ${items.length} items: ${summaries.join("; ")}.`;
}

/**
 * Deterministic, grounded answer for common inventory questions, used by the
 * keyword chat fallback (and as a safety net when the LLM refuses). Matches
 * item names, category names, and shelf labels from the live inventory tables.
 */
export function findInventoryAnswer(question: string): InventoryFallbackAnswer | null {
  if (typeof question !== "string" || !question.trim()) return null;
  const queryTokens = new Set(inventoryTokens(question));
  if (queryTokens.size === 0) return null;

  const { categories, items } = listInventory();
  const categoryById = new Map(categories.map((category) => [category.id, category]));

  let bestItemScore = 0;
  const itemScores = new Map<InventoryItem, number>();
  for (const item of items) {
    const nameScore = overlapScore(queryTokens, item.name) * 4;
    const shelfScore = overlapScore(queryTokens, item.shelfLabel) * 2;
    const total = nameScore + shelfScore;
    if (total > 0) itemScores.set(item, total);
    if (total > bestItemScore) bestItemScore = total;
  }

  let bestCategory: InventoryCategory | null = null;
  let bestCategoryScore = 0;
  for (const category of categories) {
    const score = overlapScore(queryTokens, category.name) * 3;
    if (score > bestCategoryScore) {
      bestCategoryScore = score;
      bestCategory = category;
    }
  }

  if (bestItemScore >= 4 && bestItemScore >= bestCategoryScore) {
    const topItems = items
      .filter((item) => (itemScores.get(item) ?? 0) === bestItemScore)
      .slice(0, 3);
    if (topItems.length > 0) {
      const linked = Array.from(
        new Set(
          topItems
            .map((item) => item.linkedPostSlug)
            .filter((slug): slug is string => Boolean(slug)),
        ),
      );
      return {
        answer: topItems
          .map((item) => describeInventoryItem(item, categoryById.get(item.categoryId)))
          .join(" "),
        linkedPostSlugs: linked,
      };
    }
  }

  if (bestCategory && bestCategoryScore >= 3) {
    const categoryItems = items.filter((item) => item.categoryId === bestCategory.id);
    const linked = Array.from(
      new Set(
        categoryItems
          .map((item) => item.linkedPostSlug)
          .filter((slug): slug is string => Boolean(slug)),
      ),
    );
    return {
      answer: describeInventoryCategory(bestCategory, categoryItems),
      linkedPostSlugs: linked,
    };
  }

  if (queryTokens.has("inventory")) {
    const summary = categories
      .map((category) => {
        const count = items.filter((item) => item.categoryId === category.id).length;
        return `${category.name} (${count} items)`;
      })
      .join(", ");
    return {
      answer: `The Valley of the Commons shared inventory has ${categories.length} categories and ${items.length} items in total: ${summary}.`,
      linkedPostSlugs: [],
    };
  }

  return null;
}
