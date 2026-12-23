import { getDb } from "./db";
import { ensurePgSchema, getPgPool, isPostgresEnabled } from "./pg";
import { isHubRole } from "./rbac";
import type { HubRole, HubUser } from "./types";

const DEFAULT_ADMIN_EMAILS = ["samer.samm12@gmail.com"];

type SqliteUserRow = {
  id: string;
  email: string | null;
  name: string;
  avatar_url: string | null;
  auth_provider: string;
  role: string;
  approved: number | boolean;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
};

type PgUserRow = {
  id: string;
  email: string | null;
  name: string;
  avatar_url: string | null;
  auth_provider: string;
  role: string;
  approved: boolean;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
};

const sqliteUsersSchemaReady = new WeakSet<object>();

function ensureSqliteUsersTable() {
  const db = getDb();
  if (!sqliteUsersSchemaReady.has(db)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS hub_users (
        id TEXT PRIMARY KEY,
        email TEXT,
        name TEXT NOT NULL DEFAULT '',
        avatar_url TEXT,
        auth_provider TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'member',
        approved INTEGER NOT NULL DEFAULT 0,
        last_seen_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hub_users_email ON hub_users (email);
    `);
    sqliteUsersSchemaReady.add(db);
  }
  return db;
}

function roleOrMember(value: unknown): HubRole {
  return isHubRole(value) ? value : "member";
}

function mapSqliteUser(row: SqliteUserRow): HubUser {
  return {
    id: row.id,
    email: row.email ?? null,
    name: row.name ?? "",
    avatarUrl: row.avatar_url ?? null,
    authProvider: row.auth_provider ?? "",
    role: roleOrMember(row.role),
    approved: Boolean(row.approved),
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPgUser(row: PgUserRow): HubUser {
  return {
    id: row.id,
    email: row.email ?? null,
    name: row.name ?? "",
    avatarUrl: row.avatar_url ?? null,
    authProvider: row.auth_provider ?? "",
    role: roleOrMember(row.role),
    approved: Boolean(row.approved),
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeEmail(email: string | null | undefined): string | null {
  if (typeof email !== "string") return null;
  const trimmed = email.trim().toLowerCase();
  return trimmed || null;
}

/** Parses ADMIN_EMAILS (comma-separated, lowercased, trimmed). */
export function getAdminEmails(): string[] {
  const raw = process.env.ADMIN_EMAILS;
  if (raw === undefined) return [...DEFAULT_ADMIN_EMAILS];
  const parsed = raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : [...DEFAULT_ADMIN_EMAILS];
}

export function isAdminEmail(email: string | null | undefined): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  return getAdminEmails().includes(normalized);
}

export interface UpsertUserOnLoginInput {
  id: string;
  email: string | null;
  name: string;
  avatarUrl: string | null;
  authProvider: string;
  defaultRole?: HubRole;
}

/** Creates or refreshes a hub user on successful sign-in. */
export async function upsertUserOnLogin(input: UpsertUserOnLoginInput): Promise<HubUser> {
  const now = nowIso();
  const email = normalizeEmail(input.email);
  const name = input.name?.trim() || email?.split("@")[0] || "Member";
  const avatarUrl = input.avatarUrl ?? null;
  const authProvider = input.authProvider || "";
  const adminEmail = isAdminEmail(email);

  if (isPostgresEnabled()) {
    await ensurePgSchema();
    const pool = getPgPool();
    if (!pool) throw new Error("Postgres pool unavailable");
    const existingResult = await pool.query<PgUserRow>(
      "SELECT * FROM hub_users WHERE id = $1",
      [input.id],
    );
    const existing = existingResult.rows[0];

    if (existing) {
      const nextRole: HubRole = adminEmail ? "admin" : mapPgUser(existing).role;
      const nextApproved = adminEmail ? true : Boolean(existing.approved);
      const updated = await pool.query<PgUserRow>(
        `UPDATE hub_users SET
           email = COALESCE($2, email),
           name = $3,
           avatar_url = $4,
           auth_provider = $5,
           role = $6,
           approved = $7,
           last_seen_at = $8,
           updated_at = $8
         WHERE id = $1
         RETURNING *`,
        [
          input.id,
          email,
          name || existing.name,
          avatarUrl,
          authProvider,
          nextRole,
          nextApproved,
          now,
        ],
      );
      return mapPgUser(updated.rows[0]);
    }

    const role: HubRole = adminEmail ? "admin" : input.defaultRole ?? "member";
    const approved = adminEmail;
    const inserted = await pool.query<PgUserRow>(
      `INSERT INTO hub_users
         (id, email, name, avatar_url, auth_provider, role, approved, last_seen_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $8)
       RETURNING *`,
      [input.id, email, name, avatarUrl, authProvider, role, approved, now],
    );
    return mapPgUser(inserted.rows[0]);
  }

  const db = ensureSqliteUsersTable();
  const existing = db.prepare("SELECT * FROM hub_users WHERE id = ?").get(input.id) as
    | SqliteUserRow
    | undefined;

  if (existing) {
    const existingUser = mapSqliteUser(existing);
    const nextRole: HubRole = adminEmail ? "admin" : existingUser.role;
    const nextApproved = adminEmail ? 1 : existing.approved ? 1 : 0;
    db.prepare(
      `UPDATE hub_users SET
         email = COALESCE(?, email),
         name = ?,
         avatar_url = ?,
         auth_provider = ?,
         role = ?,
         approved = ?,
         last_seen_at = ?,
         updated_at = ?
       WHERE id = ?`,
    ).run(
      email,
      name || existing.name,
      avatarUrl,
      authProvider,
      nextRole,
      nextApproved,
      now,
      now,
      input.id,
    );
    const updated = db.prepare("SELECT * FROM hub_users WHERE id = ?").get(input.id) as SqliteUserRow;
    return mapSqliteUser(updated);
  }

  const role: HubRole = adminEmail ? "admin" : input.defaultRole ?? "member";
  const approved = adminEmail ? 1 : 0;
  db.prepare(
    `INSERT INTO hub_users
       (id, email, name, avatar_url, auth_provider, role, approved, last_seen_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(input.id, email, name, avatarUrl, authProvider, role, approved, now, now, now);
  const created = db.prepare("SELECT * FROM hub_users WHERE id = ?").get(input.id) as SqliteUserRow;
  return mapSqliteUser(created);
}

export async function listUsers(): Promise<HubUser[]> {
  if (isPostgresEnabled()) {
    await ensurePgSchema();
    const pool = getPgPool();
    if (!pool) return [];
    const result = await pool.query<PgUserRow>(
      "SELECT * FROM hub_users ORDER BY created_at DESC, name ASC",
    );
    return result.rows.map(mapPgUser);
  }
  const db = ensureSqliteUsersTable();
  const rows = db
    .prepare("SELECT * FROM hub_users ORDER BY created_at DESC, name ASC")
    .all() as SqliteUserRow[];
  return rows.map(mapSqliteUser);
}

export async function getUserById(id: string): Promise<HubUser | null> {
  if (!id) return null;
  if (isPostgresEnabled()) {
    await ensurePgSchema();
    const pool = getPgPool();
    if (!pool) return null;
    const result = await pool.query<PgUserRow>("SELECT * FROM hub_users WHERE id = $1", [id]);
    return result.rows[0] ? mapPgUser(result.rows[0]) : null;
  }
  const db = ensureSqliteUsersTable();
  const row = db.prepare("SELECT * FROM hub_users WHERE id = ?").get(id) as
    | SqliteUserRow
    | undefined;
  return row ? mapSqliteUser(row) : null;
}

export async function getUserByEmail(email: string): Promise<HubUser | null> {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  if (isPostgresEnabled()) {
    await ensurePgSchema();
    const pool = getPgPool();
    if (!pool) return null;
    const result = await pool.query<PgUserRow>(
      "SELECT * FROM hub_users WHERE lower(email) = $1 ORDER BY created_at ASC LIMIT 1",
      [normalized],
    );
    return result.rows[0] ? mapPgUser(result.rows[0]) : null;
  }
  const db = ensureSqliteUsersTable();
  const row = db
    .prepare("SELECT * FROM hub_users WHERE lower(email) = ? ORDER BY created_at ASC LIMIT 1")
    .get(normalized) as SqliteUserRow | undefined;
  return row ? mapSqliteUser(row) : null;
}

export interface UserRolePatch {
  role?: HubRole;
  approved?: boolean;
}

export async function updateUserRoleAndApproval(
  id: string,
  patch: UserRolePatch,
): Promise<HubUser | null> {
  const existing = await getUserById(id);
  if (!existing) return null;

  const nextRole = patch.role !== undefined && isHubRole(patch.role) ? patch.role : existing.role;
  const nextApproved = patch.approved !== undefined ? Boolean(patch.approved) : existing.approved;
  const now = nowIso();

  if (isPostgresEnabled()) {
    await ensurePgSchema();
    const pool = getPgPool();
    if (!pool) return null;
    const result = await pool.query<PgUserRow>(
      `UPDATE hub_users SET role = $2, approved = $3, updated_at = $4
       WHERE id = $1 RETURNING *`,
      [id, nextRole, nextApproved, now],
    );
    return result.rows[0] ? mapPgUser(result.rows[0]) : null;
  }

  const db = ensureSqliteUsersTable();
  db.prepare("UPDATE hub_users SET role = ?, approved = ?, updated_at = ? WHERE id = ?").run(
    nextRole,
    nextApproved ? 1 : 0,
    now,
    id,
  );
  const updated = db.prepare("SELECT * FROM hub_users WHERE id = ?").get(id) as
    | SqliteUserRow
    | undefined;
  return updated ? mapSqliteUser(updated) : null;
}

/** No-op retained for symmetry with other store resets. */
export function resetUsersSchemaMemo(): void {
  // Schema readiness is tracked per SQLite instance via WeakSet.
}
