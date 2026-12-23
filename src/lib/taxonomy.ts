import { randomUUID } from "node:crypto";

import { deleteRoom, getDb } from "./db";
import {
  deleteTableRowFromPg,
  isPostgresEnabled,
  syncTableRowById,
} from "./pg";
import { listCategories } from "./curator";
import type { Category } from "./curator";
import type { BelfrySession } from "./types";

type Db = ReturnType<typeof getDb>;

type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  description: string;
  space_id: string | null;
  color: string;
  icon: string;
  created_at: string;
  updated_at: string;
};

export interface CategoryInput {
  name: string;
  description?: string;
  spaceId?: string | null;
  color?: string;
  icon?: string;
}

export interface CategoryPatch {
  name?: string;
  description?: string;
  spaceId?: string | null;
  color?: string;
  icon?: string;
}

export interface DeleteCategoryResult {
  deleted: true;
  id: string;
  unlinkedPosts: number;
  reassignedTo: string | null;
}

const ensuredDatabases = new WeakSet<object>();

function nowIso(): string {
  return new Date().toISOString();
}

function mapCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description ?? "",
    spaceId: row.space_id ?? null,
    color: row.color || "#d97706",
    icon: row.icon || "folder",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Ensures the curator tables and wiki_pages.category_id column exist. */
function ensureSchema(): Db {
  const db = getDb();
  if (ensuredDatabases.has(db)) return db;

  // listCategories() ensures the curator schema and seeds starter taxonomy.
  listCategories();

  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      space_id TEXT,
      color TEXT NOT NULL DEFAULT '#d97706',
      icon TEXT NOT NULL DEFAULT 'folder',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS curator_actions (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      target_name TEXT NOT NULL DEFAULT '',
      reasoning TEXT NOT NULL,
      model_used TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const pageColumns = db.prepare("PRAGMA table_info(wiki_pages)").all() as Array<{ name: string }>;
  if (!pageColumns.some((column) => column.name === "category_id")) {
    db.exec("ALTER TABLE wiki_pages ADD COLUMN category_id TEXT");
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_wiki_pages_category_id ON wiki_pages(category_id);
    CREATE INDEX IF NOT EXISTS idx_curator_actions_created ON curator_actions(created_at);
  `);

  ensuredDatabases.add(db);
  return db;
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return slug || "item";
}

function uniqueCategorySlug(db: Db, name: string, excludeId?: string): string {
  const base = slugify(name);
  let candidate = base;
  let suffix = 2;
  for (;;) {
    const row = db.prepare("SELECT id FROM categories WHERE slug = ?").get(candidate) as
      | { id: string }
      | undefined;
    if (!row || row.id === excludeId) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
}

function normalizeActor(actorLabel?: string): string {
  return actorLabel?.trim() || "host";
}

function insertActionRow(
  db: Db,
  action: string,
  targetType: "space" | "category" | "post",
  targetId: string,
  targetName: string,
  reasoning: string,
  actorLabel?: string,
): string {
  const id = `act-${randomUUID()}`;
  db.prepare(
    `INSERT INTO curator_actions
      (id, action, target_type, target_id, target_name, reasoning, model_used, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    action,
    targetType,
    targetId,
    targetName,
    reasoning,
    normalizeActor(actorLabel),
    nowIso(),
  );
  syncTableRowById(db, "curator_actions", id);
  return id;
}

export function getCategory(id: string): Category | null {
  const db = ensureSchema();
  const row = db.prepare("SELECT * FROM categories WHERE id = ?").get(id) as
    | CategoryRow
    | undefined;
  return row ? mapCategory(row) : null;
}

export function createCategory(input: CategoryInput, actorLabel?: string): Category {
  const db = ensureSchema();
  const name = input.name.trim() || "Untitled Category";
  const now = nowIso();
  const category: Category = {
    id: `cat-${randomUUID()}`,
    name,
    slug: uniqueCategorySlug(db, name),
    description: input.description?.trim() ?? "",
    spaceId: input.spaceId?.trim() || null,
    color: input.color?.trim() || "#d97706",
    icon: input.icon?.trim() || "folder",
    createdAt: now,
    updatedAt: now,
  };

  const insert = db.transaction(() => {
    db.prepare(
      `INSERT INTO categories
        (id, name, slug, description, space_id, color, icon, created_at, updated_at)
       VALUES (@id, @name, @slug, @description, @spaceId, @color, @icon, @createdAt, @updatedAt)`,
    ).run(category);
    insertActionRow(
      db,
      "create_category",
      "category",
      category.id,
      category.name,
      `Created category "${category.name}"${actorLabel ? ` by ${actorLabel.trim()}` : ""}.`,
      actorLabel,
    );
  });
  insert();
  syncTableRowById(db, "categories", category.id);

  return category;
}

export function updateCategory(
  id: string,
  patch: CategoryPatch,
  actorLabel?: string,
): Category | null {
  const db = ensureSchema();
  const existing = getCategory(id);
  if (!existing) return null;

  const name =
    patch.name !== undefined && patch.name.trim() ? patch.name.trim() : existing.name;
  const slug =
    name !== existing.name ? uniqueCategorySlug(db, name, existing.id) : existing.slug;
  const next: Category = {
    ...existing,
    name,
    slug,
    description: patch.description !== undefined ? patch.description.trim() : existing.description,
    spaceId:
      patch.spaceId !== undefined ? patch.spaceId?.trim() || null : existing.spaceId,
    color: patch.color !== undefined && patch.color.trim() ? patch.color.trim() : existing.color,
    icon: patch.icon !== undefined && patch.icon.trim() ? patch.icon.trim() : existing.icon,
    updatedAt: nowIso(),
  };

  const update = db.transaction(() => {
    db.prepare(
      `UPDATE categories SET
        name = @name, slug = @slug, description = @description, space_id = @spaceId,
        color = @color, icon = @icon, updated_at = @updatedAt
       WHERE id = @id`,
    ).run(next);
    insertActionRow(
      db,
      "edit_category",
      "category",
      next.id,
      next.name,
      `Updated category "${next.name}"${actorLabel ? ` by ${actorLabel.trim()}` : ""}.`,
      actorLabel,
    );
  });
  update();
  syncTableRowById(db, "categories", next.id);

  return next;
}

export function deleteCategory(
  id: string,
  reassignToCategoryId?: string | null,
  actorLabel?: string,
): DeleteCategoryResult | null {
  const db = ensureSchema();
  const existing = getCategory(id);
  if (!existing) return null;

  const reassignCandidate = reassignToCategoryId?.trim() || null;
  const reassignRow =
    reassignCandidate && reassignCandidate !== id
      ? (db.prepare("SELECT id, name FROM categories WHERE id = ?").get(reassignCandidate) as
          | { id: string; name: string }
          | undefined)
      : undefined;
  const reassignTo = reassignRow?.id ?? null;

  const remove = db.transaction((): DeleteCategoryResult => {
    const affectedRows = db
      .prepare("SELECT id FROM wiki_pages WHERE category_id = ?")
      .all(id) as Array<{ id: string }>;
    const affected = reassignTo
      ? db
          .prepare("UPDATE wiki_pages SET category_id = ? WHERE category_id = ?")
          .run(reassignTo, id)
      : db.prepare("UPDATE wiki_pages SET category_id = NULL WHERE category_id = ?").run(id);

    db.prepare("DELETE FROM categories WHERE id = ?").run(id);

    const reasoning = reassignRow
      ? `Deleted category "${existing.name}" and reassigned ${affected.changes} post${affected.changes === 1 ? "" : "s"} to "${reassignRow.name}".`
      : `Deleted category "${existing.name}" (${affected.changes} post${affected.changes === 1 ? "" : "s"} unlinked).`;
    insertActionRow(db, "delete_category", "category", id, existing.name, reasoning, actorLabel);

    if (isPostgresEnabled()) {
      for (const row of affectedRows) {
        syncTableRowById(db, "wiki_pages", row.id);
      }
    }

    return {
      deleted: true,
      id,
      unlinkedPosts: affected.changes,
      reassignedTo: reassignTo,
    };
  });

  const result = remove();
  if (result.deleted && isPostgresEnabled()) {
    deleteTableRowFromPg("categories", id);
  }
  return result;
}

/** Friendly actor label for manually logged curator actions. */
export function actorLabelForSession(
  session: Pick<BelfrySession, "email" | "nip05" | "profile" | "pubkey">,
): string {
  return (
    session.email?.trim() ||
    session.nip05?.trim() ||
    session.profile?.displayName?.trim() ||
    session.profile?.name?.trim() ||
    session.pubkey.slice(0, 12) ||
    "host"
  );
}

/** Logs a manual space mutation into curator_actions. */
export function logSpaceAction(
  action: string,
  spaceId: string,
  spaceName: string,
  reasoning: string,
  actorLabel?: string,
): void {
  const db = ensureSchema();
  insertActionRow(db, action, "space", spaceId, spaceName, reasoning, actorLabel);
}

export { deleteRoom };
