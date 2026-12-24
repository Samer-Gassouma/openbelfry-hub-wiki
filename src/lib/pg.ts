import { Pool, type PoolClient, type PoolConfig } from "pg";

/**
 * Supabase Postgres persistence layer.
 *
 * When DATABASE_URL is set, every SQLite write is queued and mirrored to
 * Postgres, and cold-started serverless instances hydrate local SQLite from
 * Postgres before serving reads. When DATABASE_URL is unset (local dev/tests)
 * every helper here is a no-op so the app behaves exactly like before.
 *
 * Production Supabase uses a normalized schema (`wiki_pages.body_md`,
 * `sync_meta.version` with `key = 'global'`, …). Older JSON-blob tables
 * (`id`, `data JSONB`) are still readable if present.
 */

export type SyncTable =
  | "rooms"
  | "categories"
  | "wiki_pages"
  | "wiki_revisions"
  | "curator_actions"
  | "inventory_categories"
  | "inventory_items"
  | "post_jobs";

const SYNC_TABLES: readonly SyncTable[] = [
  "rooms",
  "categories",
  "wiki_pages",
  "wiki_revisions",
  "curator_actions",
  "inventory_categories",
  "inventory_items",
  "post_jobs",
] as const;

/** Insert order (parents before children) used when hydrating SQLite. */
const INSERT_ORDER: readonly SyncTable[] = SYNC_TABLES;
/** Delete order (children before parents). */
const DELETE_ORDER: readonly SyncTable[] = [...SYNC_TABLES].reverse();

const SYNC_META_KEY = "global";

type TableShape = "json" | "normalized";

type PgWriteOp =
  | { type: "upsert"; table: SyncTable; id: string; row: Record<string, unknown> }
  | { type: "delete"; table: SyncTable; id: string };

interface LocalSyncState {
  hydrated: boolean;
  version: number;
  syncing: Promise<void> | null;
}

interface PgGlobals {
  __openbelfryPgPool?: Pool;
  __openbelfryPgPoolUrl?: string;
  __openbelfryPgSchemaReady?: Promise<void>;
  __openbelfryPgSchemaPool?: Pool;
  __openbelfryPgQueue?: PgWriteOp[];
  __openbelfryPgFlushChain?: Promise<void>;
  __openbelfryPgAutoFlush?: ReturnType<typeof setTimeout>;
  __openbelfryPgLocalStates?: WeakMap<object, LocalSyncState>;
  __openbelfryPgTableShapes?: Map<string, TableShape>;
  __openbelfryPgTableColumns?: Map<string, Set<string>>;
}

function globals(): PgGlobals {
  return globalThis as unknown as PgGlobals;
}

function getQueue(): PgWriteOp[] {
  const g = globals();
  if (!g.__openbelfryPgQueue) g.__openbelfryPgQueue = [];
  return g.__openbelfryPgQueue;
}

function getLocalStates(): WeakMap<object, LocalSyncState> {
  const g = globals();
  if (!g.__openbelfryPgLocalStates) g.__openbelfryPgLocalStates = new WeakMap();
  return g.__openbelfryPgLocalStates;
}

function getLocalState(db: object): LocalSyncState {
  const states = getLocalStates();
  let state = states.get(db);
  if (!state) {
    state = { hydrated: false, version: -1, syncing: null };
    states.set(db, state);
  }
  return state;
}

function getTableShapes(): Map<string, TableShape> {
  const g = globals();
  if (!g.__openbelfryPgTableShapes) g.__openbelfryPgTableShapes = new Map();
  return g.__openbelfryPgTableShapes;
}

function getTableColumns(): Map<string, Set<string>> {
  const g = globals();
  if (!g.__openbelfryPgTableColumns) g.__openbelfryPgTableColumns = new Map();
  return g.__openbelfryPgTableColumns;
}

/** True when DATABASE_URL is configured and Postgres mirroring is active. */
export function isPostgresEnabled(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

/**
 * Builds pg Pool options from a connection URL.
 *
 * pg-connection-string parses `?sslmode=require` into `ssl: {}` (which means
 * `rejectUnauthorized: true`), overriding our explicit ssl option and causing
 * "self-signed certificate in certificate chain" against Supabase's pooler.
 * Strip `sslmode` so our SSL settings take effect (except for explicit disable).
 */
export function buildPgPoolConfig(url: string): PoolConfig {
  const baseOptions = {
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 3_000,
  };
  try {
    const parsed = new URL(url);
    const sslmode = parsed.searchParams.get("sslmode")?.toLowerCase();
    parsed.searchParams.delete("sslmode");
    if (sslmode === "disable") {
      return {
        connectionString: parsed.toString(),
        ssl: false,
        ...baseOptions,
      };
    }
    return {
      connectionString: parsed.toString(),
      ssl: { rejectUnauthorized: false },
      ...baseOptions,
    };
  } catch {
    return {
      connectionString: url,
      ssl: { rejectUnauthorized: false },
      ...baseOptions,
    };
  }
}

/** Returns the shared pg Pool singleton, or null when DATABASE_URL is unset. */
export function getPgPool(): Pool | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;
  const g = globals();
  if (g.__openbelfryPgPool && g.__openbelfryPgPoolUrl === url) {
    return g.__openbelfryPgPool;
  }
  if (g.__openbelfryPgPool) {
    void g.__openbelfryPgPool.end().catch(() => undefined);
  }
  const pool = new Pool(buildPgPoolConfig(url));
  pool.on("error", (error) => {
    console.warn("[pg] idle client error:", error.message);
  });
  g.__openbelfryPgPool = pool;
  g.__openbelfryPgPoolUrl = url;
  return pool;
}

function isSyncTable(value: string): value is SyncTable {
  return (SYNC_TABLES as readonly string[]).includes(value);
}

function nowIso(): string {
  return new Date().toISOString();
}

function asString(value: unknown, fallback = ""): string {
  if (value === undefined || value === null) return fallback;
  return String(value);
}

function asNullableString(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value);
  return text.length > 0 ? text : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function slugifyValue(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "item";
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string" && value.trim()) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Extra columns so SQLite rows round-trip through the normalized Supabase schema. */
const EXTRA_COLUMNS: Record<SyncTable, ReadonlyArray<{ name: string; ddl: string }>> = {
  rooms: [
    { name: "zone_type", ddl: "TEXT NOT NULL DEFAULT 'indoor'" },
    { name: "width", ddl: "DOUBLE PRECISION NOT NULL DEFAULT 4" },
    { name: "depth", ddl: "DOUBLE PRECISION NOT NULL DEFAULT 4" },
    { name: "scan_glb_url", ddl: "TEXT" },
    { name: "sqlite_row", ddl: "JSONB" },
  ],
  categories: [
    { name: "space_id", ddl: "TEXT" },
    { name: "sqlite_row", ddl: "JSONB" },
  ],
  wiki_pages: [
    { name: "related_slugs", ddl: "TEXT NOT NULL DEFAULT '[]'" },
    { name: "video_url", ddl: "TEXT" },
    { name: "audio_url", ddl: "TEXT" },
    { name: "location_mode", ddl: "TEXT NOT NULL DEFAULT 'indoor'" },
    { name: "lat", ddl: "DOUBLE PRECISION" },
    { name: "lng", ddl: "DOUBLE PRECISION" },
    { name: "altitude", ddl: "DOUBLE PRECISION" },
    { name: "heading", ddl: "DOUBLE PRECISION" },
    { name: "pin_x", ddl: "DOUBLE PRECISION NOT NULL DEFAULT 0" },
    { name: "pin_y", ddl: "DOUBLE PRECISION NOT NULL DEFAULT 0" },
    { name: "pin_z", ddl: "DOUBLE PRECISION NOT NULL DEFAULT 0" },
    { name: "steward_contact", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "rules_json", ddl: "TEXT NOT NULL DEFAULT '[]'" },
    { name: "video_highlights", ddl: "TEXT NOT NULL DEFAULT '[]'" },
    { name: "sqlite_row", ddl: "JSONB" },
  ],
  wiki_revisions: [
    { name: "version", ddl: "INTEGER NOT NULL DEFAULT 1" },
    { name: "snapshot_json", ddl: "TEXT NOT NULL DEFAULT '{}'" },
    { name: "author_pubkey", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "author_name", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "sqlite_row", ddl: "JSONB" },
  ],
  curator_actions: [
    { name: "action", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "target_type", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "target_id", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "target_name", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "reasoning", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "model_used", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "sqlite_row", ddl: "JSONB" },
  ],
  inventory_categories: [
    { name: "color", ddl: "TEXT NOT NULL DEFAULT '#d97706'" },
    { name: "sqlite_row", ddl: "JSONB" },
  ],
  inventory_items: [
    { name: "icon", ddl: "TEXT NOT NULL DEFAULT 'package'" },
    { name: "shelf_label", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "slot_order", ddl: "INTEGER NOT NULL DEFAULT 0" },
    { name: "access_role", ddl: "TEXT NOT NULL DEFAULT 'Open to all'" },
    { name: "prerequisites", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "setup_notes", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "linked_post_slug", ddl: "TEXT" },
    { name: "sqlite_row", ddl: "JSONB" },
  ],
  post_jobs: [
    { name: "mode", ddl: "TEXT NOT NULL DEFAULT 'voice'" },
    { name: "room_id", ddl: "TEXT" },
    { name: "author_id", ddl: "TEXT" },
    { name: "input_media_path", ddl: "TEXT NOT NULL DEFAULT ''" },
    { name: "input_media_url", ddl: "TEXT" },
    { name: "error_message", ddl: "TEXT" },
    { name: "seen_at", ddl: "TEXT" },
    { name: "sqlite_row", ddl: "JSONB" },
  ],
};

const NORMALIZED_TABLE_DDL: Record<SyncTable, string> = {
  rooms: `
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      floor TEXT NOT NULL DEFAULT 'Ground',
      description TEXT NOT NULL DEFAULT '',
      location_mode TEXT NOT NULL DEFAULT 'indoor',
      x DOUBLE PRECISION NOT NULL DEFAULT 0,
      y DOUBLE PRECISION NOT NULL DEFAULT 0,
      z DOUBLE PRECISION NOT NULL DEFAULT 0,
      lat DOUBLE PRECISION,
      lng DOUBLE PRECISION,
      color TEXT NOT NULL DEFAULT '#6366f1',
      capacity INTEGER,
      amenities_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,
  categories: `
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT 'folder',
      color TEXT NOT NULL DEFAULT '#6366f1',
      parent_id TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,
  wiki_pages: `
    CREATE TABLE IF NOT EXISTS wiki_pages (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      body_md TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      category_id TEXT,
      entry_type TEXT NOT NULL DEFAULT 'wiki',
      parent_slug TEXT,
      room_id TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      media_json TEXT NOT NULL DEFAULT '[]',
      highlights_json TEXT NOT NULL DEFAULT '[]',
      required_role TEXT NOT NULL DEFAULT 'viewer',
      author_name TEXT NOT NULL DEFAULT 'Anonymous',
      author_email TEXT,
      author_pubkey TEXT,
      status TEXT NOT NULL DEFAULT 'published',
      pinned INTEGER NOT NULL DEFAULT 0,
      event_start TEXT,
      event_end TEXT,
      event_location TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,
  wiki_revisions: `
    CREATE TABLE IF NOT EXISTS wiki_revisions (
      id INTEGER PRIMARY KEY,
      page_id TEXT NOT NULL,
      title TEXT NOT NULL,
      body_md TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      editor_name TEXT NOT NULL DEFAULT 'Anonymous',
      editor_pubkey TEXT,
      change_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );`,
  curator_actions: `
    CREATE TABLE IF NOT EXISTS curator_actions (
      id TEXT PRIMARY KEY,
      page_id TEXT,
      page_slug TEXT,
      action_type TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      actor TEXT NOT NULL DEFAULT 'curator',
      created_at TEXT NOT NULL
    );`,
  inventory_categories: `
    CREATE TABLE IF NOT EXISTS inventory_categories (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT 'box',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,
  inventory_items: `
    CREATE TABLE IF NOT EXISTS inventory_items (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category_id TEXT,
      room_id TEXT,
      description TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 1,
      condition TEXT NOT NULL DEFAULT 'good',
      status TEXT NOT NULL DEFAULT 'available',
      image_url TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,
  post_jobs: `
    CREATE TABLE IF NOT EXISTS post_jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      title TEXT NOT NULL DEFAULT '',
      progress INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'queued',
      input_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT,
      error TEXT,
      seen INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,
};

async function loadTableColumns(client: PoolClient, table: string): Promise<Set<string>> {
  const cached = getTableColumns().get(table);
  if (cached) return cached;
  const result = await client.query<{ column_name: string }>(
    `SELECT column_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  );
  const columns = new Set(result.rows.map((row) => row.column_name));
  getTableColumns().set(table, columns);
  const jsonBlob =
    columns.has("data") &&
    !columns.has("slug") &&
    !columns.has("body_md") &&
    !columns.has("kind") &&
    !columns.has("page_id") &&
    !columns.has("action_type");
  getTableShapes().set(table, jsonBlob ? "json" : "normalized");
  return columns;
}

async function tableShape(client: PoolClient, table: SyncTable): Promise<TableShape> {
  await loadTableColumns(client, table);
  return getTableShapes().get(table) ?? "normalized";
}

/** Ensures all Postgres tables exist (idempotent) and match the live schema. */
export async function ensurePgSchema(): Promise<void> {
  if (!isPostgresEnabled()) return;
  const pool = getPgPool();
  if (!pool) return;
  const g = globals();
  if (g.__openbelfryPgSchemaReady && g.__openbelfryPgSchemaPool === pool) {
    return g.__openbelfryPgSchemaReady;
  }

  const ready = (async () => {
    const client = await pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS hub_users (
          id TEXT PRIMARY KEY,
          email TEXT,
          name TEXT NOT NULL DEFAULT '',
          avatar_url TEXT,
          auth_provider TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'editor',
          approved BOOLEAN NOT NULL DEFAULT TRUE,
          last_seen_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_hub_users_email ON hub_users (email);
        CREATE TABLE IF NOT EXISTS sync_meta (
          key TEXT PRIMARY KEY,
          version BIGINT NOT NULL DEFAULT 1,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `);

      const syncMetaColumns = await client.query<{ column_name: string }>(
        `SELECT column_name
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'sync_meta'`,
      );
      const syncMetaNames = new Set(syncMetaColumns.rows.map((row) => row.column_name));
      if (!syncMetaNames.has("version")) {
        await client.query(
          "ALTER TABLE sync_meta ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1",
        );
      }
      if (!syncMetaNames.has("updated_at")) {
        await client.query(
          "ALTER TABLE sync_meta ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()",
        );
      }

      for (const table of SYNC_TABLES) {
        await client.query(NORMALIZED_TABLE_DDL[table]);
        const columns = await client.query<{ column_name: string }>(
          `SELECT column_name
             FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = $1`,
          [table],
        );
        const names = new Set(columns.rows.map((row) => row.column_name));
        if (names.has("data") && names.size <= 3) {
          continue;
        }
        for (const extra of EXTRA_COLUMNS[table]) {
          if (!names.has(extra.name)) {
            await client.query(
              `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${extra.name} ${extra.ddl}`,
            );
          }
        }
      }

      await client.query(
        `INSERT INTO sync_meta (key, version, updated_at)
         VALUES ($1, 0, now())
         ON CONFLICT (key) DO NOTHING`,
        [SYNC_META_KEY],
      );
    } finally {
      getTableColumns().clear();
      getTableShapes().clear();
      client.release();
    }
  })();

  g.__openbelfryPgSchemaReady = ready;
  g.__openbelfryPgSchemaPool = pool;
  try {
    await ready;
  } catch (error) {
    if (g.__openbelfryPgSchemaReady === ready) g.__openbelfryPgSchemaReady = undefined;
    throw error;
  }
}

/** SQLite DDL making sure all mirrored tables exist before hydration. */
function localTableDdl(): string {
  return `
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      floor INTEGER NOT NULL DEFAULT 0,
      zone_type TEXT NOT NULL DEFAULT 'indoor',
      description TEXT NOT NULL DEFAULT '',
      x REAL NOT NULL DEFAULT 0,
      y REAL NOT NULL DEFAULT 0,
      z REAL NOT NULL DEFAULT 0,
      width REAL NOT NULL DEFAULT 4,
      depth REAL NOT NULL DEFAULT 4,
      color TEXT NOT NULL DEFAULT '#3b82f6',
      scan_glb_url TEXT
    );
    CREATE TABLE IF NOT EXISTS wiki_pages (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      markdown_body TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL,
      category_id TEXT,
      status TEXT NOT NULL DEFAULT 'published',
      entry_type TEXT NOT NULL DEFAULT 'post',
      parent_slug TEXT,
      related_slugs TEXT NOT NULL DEFAULT '[]',
      video_url TEXT,
      audio_url TEXT,
      room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
      location_mode TEXT NOT NULL DEFAULT 'indoor',
      lat REAL,
      lng REAL,
      altitude REAL,
      heading REAL,
      pin_x REAL NOT NULL DEFAULT 0,
      pin_y REAL NOT NULL DEFAULT 0,
      pin_z REAL NOT NULL DEFAULT 0,
      required_role TEXT NOT NULL DEFAULT 'viewer',
      steward_contact TEXT NOT NULL DEFAULT '',
      rules_json TEXT NOT NULL DEFAULT '[]',
      media_json TEXT NOT NULL DEFAULT '[]',
      highlights_json TEXT NOT NULL DEFAULT '[]',
      video_highlights TEXT NOT NULL DEFAULT '[]',
      author_pubkey TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wiki_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_id TEXT NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      author_pubkey TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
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
    CREATE TABLE IF NOT EXISTS post_jobs (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      stage TEXT NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0,
      room_id TEXT,
      author_id TEXT,
      input_media_path TEXT NOT NULL,
      input_media_url TEXT,
      result_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      seen_at TEXT
    );
  `;
}

type SqliteLike = {
  exec(sql: string): unknown;
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): unknown;
  };
  pragma(sql: string): unknown;
  transaction<T extends (...args: never[]) => unknown>(fn: T): T;
};

function ensureLocalTables(db: SqliteLike): void {
  db.exec(localTableDdl());
  // Older databases may be missing wiki_pages.category_id.
  try {
    const columns = db.prepare("PRAGMA table_info(wiki_pages)").all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "category_id")) {
      db.exec("ALTER TABLE wiki_pages ADD COLUMN category_id TEXT");
    }
  } catch {
    // ignore
  }
  try {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_wiki_pages_category_id ON wiki_pages(category_id);
      CREATE INDEX IF NOT EXISTS idx_curator_actions_created ON curator_actions(created_at);
      CREATE INDEX IF NOT EXISTS idx_inventory_items_category ON inventory_items(category_id);
      CREATE INDEX IF NOT EXISTS idx_inventory_items_status ON inventory_items(status);
      CREATE INDEX IF NOT EXISTS idx_post_jobs_created_at ON post_jobs(created_at);
      CREATE INDEX IF NOT EXISTS idx_post_jobs_status ON post_jobs(status);
    `);
  } catch {
    // ignore
  }
}

async function readPgVersion(client: PoolClient): Promise<number> {
  const columns = await client.query<{ column_name: string }>(
    `SELECT column_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sync_meta'`,
  );
  const names = new Set(columns.rows.map((row) => row.column_name));
  if (names.has("version")) {
    const result = await client.query<{ version: unknown }>(
      "SELECT version FROM sync_meta WHERE key = $1",
      [SYNC_META_KEY],
    );
    const parsed = Number(result.rows[0]?.version ?? 0);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  if (names.has("value")) {
    const result = await client.query<{ value: unknown }>(
      "SELECT value FROM sync_meta WHERE key = 'version'",
    );
    const parsed = Number.parseInt(String(result.rows[0]?.value ?? "0"), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

async function bumpPgVersion(client: PoolClient): Promise<number> {
  const columns = await client.query<{ column_name: string }>(
    `SELECT column_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sync_meta'`,
  );
  const names = new Set(columns.rows.map((row) => row.column_name));
  if (names.has("version")) {
    const bump = await client.query<{ version: unknown }>(
      `INSERT INTO sync_meta (key, version, updated_at)
       VALUES ($1, 1, now())
       ON CONFLICT (key) DO UPDATE SET
         version = COALESCE(sync_meta.version, 0) + 1,
         updated_at = now()
       RETURNING version`,
      [SYNC_META_KEY],
    );
    const parsed = Number(bump.rows[0]?.version ?? 1);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  }
  const bump = await client.query<{ value: unknown }>(
    `INSERT INTO sync_meta (key, value) VALUES ('version', '1')
     ON CONFLICT (key) DO UPDATE SET value =
       (COALESCE(NULLIF(sync_meta.value, ''), '0')::bigint + 1)::text
     RETURNING value`,
  );
  const parsed = Number.parseInt(String(bump.rows[0]?.value ?? "1"), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

async function pgTablesEmpty(client: PoolClient): Promise<boolean> {
  for (const table of SYNC_TABLES) {
    const result = await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
    if ((result.rowCount ?? 0) > 0) return false;
  }
  return true;
}

function rowIdOf(row: Record<string, unknown>): string | null {
  const raw = row.id;
  if (raw === undefined || raw === null) return null;
  return String(raw);
}

function snapshotFields(row: Record<string, unknown>): Record<string, unknown> {
  return parseJsonObject(row.snapshot_json) ?? {};
}

/** Maps a SQLite row onto the normalized Postgres columns for `table`. */
export function sqliteRowToPgRow(
  table: SyncTable,
  row: Record<string, unknown>,
): Record<string, unknown> {
  const id = rowIdOf(row) ?? "";
  const createdAt = asString(row.created_at, nowIso());
  const updatedAt = asString(row.updated_at, createdAt);
  const sqliteRow = { ...row };

  switch (table) {
    case "rooms": {
      const name = asString(row.name, id);
      const zoneType = asString(row.zone_type, "indoor");
      return {
        id,
        slug: asString(row.slug, slugifyValue(id || name)),
        name,
        floor: asString(row.floor, "0"),
        description: asString(row.description),
        location_mode: asString(row.location_mode, zoneType === "outdoor" ? "outdoor" : "indoor"),
        x: asNumber(row.x),
        y: asNumber(row.y),
        z: asNumber(row.z),
        lat: asNullableNumber(row.lat),
        lng: asNullableNumber(row.lng),
        color: asString(row.color, "#3b82f6"),
        capacity: asNullableNumber(row.capacity),
        amenities_json: asString(row.amenities_json, "[]"),
        created_at: createdAt,
        updated_at: updatedAt,
        zone_type: zoneType,
        width: asNumber(row.width, 4),
        depth: asNumber(row.depth, 4),
        scan_glb_url: asNullableString(row.scan_glb_url),
        sqlite_row: sqliteRow,
      };
    }
    case "categories": {
      const name = asString(row.name, id);
      return {
        id,
        slug: asString(row.slug, slugifyValue(name || id)),
        name,
        description: asString(row.description),
        icon: asString(row.icon, "folder"),
        color: asString(row.color, "#d97706"),
        parent_id: asNullableString(row.parent_id),
        sort_order: asNumber(row.sort_order),
        created_at: createdAt,
        updated_at: updatedAt,
        space_id: asNullableString(row.space_id),
        sqlite_row: sqliteRow,
      };
    }
    case "wiki_pages": {
      return {
        id,
        slug: asString(row.slug, slugifyValue(asString(row.title, id))),
        title: asString(row.title, "Untitled"),
        summary: asString(row.summary),
        body_md: asString(row.markdown_body ?? row.body_md),
        category: asString(row.category, "general"),
        category_id: asNullableString(row.category_id),
        entry_type: asString(row.entry_type, "post"),
        parent_slug: asNullableString(row.parent_slug),
        room_id: asNullableString(row.room_id),
        tags_json: asString(row.tags_json, "[]"),
        media_json: asString(row.media_json, "[]"),
        highlights_json: asString(row.highlights_json, "[]"),
        required_role: asString(row.required_role, "viewer"),
        author_name: asString(row.author_name, "Anonymous"),
        author_email: asNullableString(row.author_email),
        author_pubkey: asNullableString(row.author_pubkey),
        status: asString(row.status, "published"),
        pinned: asNumber(row.pinned),
        event_start: asNullableString(row.event_start),
        event_end: asNullableString(row.event_end),
        event_location: asNullableString(row.event_location),
        created_at: createdAt,
        updated_at: updatedAt,
        related_slugs: asString(row.related_slugs, "[]"),
        video_url: asNullableString(row.video_url),
        audio_url: asNullableString(row.audio_url),
        location_mode: asString(row.location_mode, "indoor"),
        lat: asNullableNumber(row.lat),
        lng: asNullableNumber(row.lng),
        altitude: asNullableNumber(row.altitude),
        heading: asNullableNumber(row.heading),
        pin_x: asNumber(row.pin_x),
        pin_y: asNumber(row.pin_y),
        pin_z: asNumber(row.pin_z),
        steward_contact: asString(row.steward_contact),
        rules_json: asString(row.rules_json, "[]"),
        video_highlights: asString(row.video_highlights, "[]"),
        sqlite_row: sqliteRow,
      };
    }
    case "wiki_revisions": {
      const snapshot = snapshotFields(row);
      return {
        id: asNumber(row.id),
        page_id: asString(row.page_id),
        title: asString(snapshot.title ?? row.title, "Untitled"),
        body_md: asString(snapshot.markdownBody ?? snapshot.markdown_body ?? row.body_md),
        summary: asString(snapshot.summary ?? row.summary),
        editor_name: asString(row.author_name ?? row.editor_name, "Anonymous"),
        editor_pubkey: asNullableString(row.author_pubkey ?? row.editor_pubkey),
        change_note: asString(row.change_note),
        created_at: createdAt,
        version: asNumber(row.version, 1),
        snapshot_json: asString(row.snapshot_json, JSON.stringify(snapshot)),
        author_pubkey: asString(row.author_pubkey),
        author_name: asString(row.author_name),
        sqlite_row: sqliteRow,
      };
    }
    case "curator_actions": {
      const details = {
        action: row.action,
        target_type: row.target_type,
        target_id: row.target_id,
        target_name: row.target_name,
        reasoning: row.reasoning,
        model_used: row.model_used,
      };
      return {
        id,
        page_id: row.target_type === "page" || row.target_type === "wiki" ? asNullableString(row.target_id) : asNullableString(row.page_id),
        page_slug: asNullableString(row.page_slug),
        action_type: asString(row.action ?? row.action_type, "unknown"),
        details_json: asString(row.details_json, JSON.stringify(details)),
        actor: asString(row.actor ?? row.model_used, "curator"),
        created_at: createdAt,
        action: asString(row.action),
        target_type: asString(row.target_type),
        target_id: asString(row.target_id),
        target_name: asString(row.target_name),
        reasoning: asString(row.reasoning),
        model_used: asString(row.model_used),
        sqlite_row: sqliteRow,
      };
    }
    case "inventory_categories": {
      const name = asString(row.name, id);
      return {
        id,
        slug: asString(row.slug, slugifyValue(name || id)),
        name,
        description: asString(row.description),
        icon: asString(row.icon, "box"),
        sort_order: asNumber(row.sort_order),
        created_at: createdAt,
        updated_at: updatedAt,
        color: asString(row.color, "#d97706"),
        sqlite_row: sqliteRow,
      };
    }
    case "inventory_items": {
      const name = asString(row.name, id);
      return {
        id,
        slug: asString(row.slug, slugifyValue(`${name}-${id}`)),
        name,
        category_id: asNullableString(row.category_id),
        room_id: asNullableString(row.room_id),
        description: asString(row.description),
        quantity: asNumber(row.quantity, 1),
        condition: asString(row.condition, "good"),
        status: asString(row.status, "available"),
        image_url: asNullableString(row.image_url),
        tags_json: asString(row.tags_json, "[]"),
        notes: asString(row.notes ?? row.setup_notes),
        created_at: createdAt,
        updated_at: updatedAt,
        icon: asString(row.icon, "package"),
        shelf_label: asString(row.shelf_label),
        slot_order: asNumber(row.slot_order),
        access_role: asString(row.access_role, "Open to all"),
        prerequisites: asString(row.prerequisites),
        setup_notes: asString(row.setup_notes),
        linked_post_slug: asNullableString(row.linked_post_slug),
        sqlite_row: sqliteRow,
      };
    }
    case "post_jobs": {
      const input = {
        mode: row.mode,
        room_id: row.room_id,
        author_id: row.author_id,
        input_media_path: row.input_media_path,
        input_media_url: row.input_media_url,
      };
      return {
        id,
        kind: asString(row.kind ?? row.mode, "voice"),
        status: asString(row.status, "queued"),
        title: asString(row.title),
        progress: asNumber(row.progress),
        stage: asString(row.stage, "queued"),
        input_json: asString(row.input_json, JSON.stringify(input)),
        result_json: row.result_json === undefined ? null : row.result_json,
        error: row.error_message ?? row.error ?? null,
        seen: row.seen_at ? 1 : asNumber(row.seen),
        created_by: asNullableString(row.author_id ?? row.created_by),
        created_at: createdAt,
        updated_at: updatedAt,
        mode: asString(row.mode ?? row.kind, "voice"),
        room_id: asNullableString(row.room_id),
        author_id: asNullableString(row.author_id ?? row.created_by),
        input_media_path: asString(row.input_media_path),
        input_media_url: asNullableString(row.input_media_url),
        error_message: asNullableString(row.error_message ?? row.error),
        seen_at: asNullableString(row.seen_at),
        sqlite_row: sqliteRow,
      };
    }
    default: {
      const exhaustive: never = table;
      throw new Error(`Unhandled sync table: ${String(exhaustive)}`);
    }
  }
}

/** Maps a Postgres row back onto the SQLite column names for `table`. */
export function pgRowToSqliteRow(
  table: SyncTable,
  row: Record<string, unknown>,
): Record<string, unknown> {
  const stored = parseJsonObject(row.sqlite_row);
  if (stored) return stored;
  if (row.data !== undefined) {
    const blob = parseJsonObject(row.data);
    if (blob) return blob;
  }

  switch (table) {
    case "rooms": {
      const floorRaw = row.floor;
      const floor =
        typeof floorRaw === "number"
          ? floorRaw
          : Number.parseInt(String(floorRaw ?? "0"), 10);
      return {
        id: row.id,
        name: row.name,
        floor: Number.isFinite(floor) ? floor : 0,
        zone_type: row.zone_type ?? row.location_mode ?? "indoor",
        description: row.description ?? "",
        x: asNumber(row.x),
        y: asNumber(row.y),
        z: asNumber(row.z),
        width: asNumber(row.width, 4),
        depth: asNumber(row.depth, 4),
        color: row.color ?? "#3b82f6",
        scan_glb_url: row.scan_glb_url ?? null,
      };
    }
    case "categories":
      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description ?? "",
        space_id: row.space_id ?? null,
        color: row.color ?? "#d97706",
        icon: row.icon ?? "folder",
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    case "wiki_pages":
      return {
        id: row.id,
        slug: row.slug,
        title: row.title,
        summary: row.summary ?? "",
        markdown_body: row.markdown_body ?? row.body_md ?? "",
        category: row.category ?? "general",
        category_id: row.category_id ?? null,
        status: row.status ?? "published",
        entry_type: row.entry_type ?? "post",
        parent_slug: row.parent_slug ?? null,
        related_slugs: row.related_slugs ?? "[]",
        video_url: row.video_url ?? null,
        audio_url: row.audio_url ?? null,
        room_id: row.room_id ?? null,
        location_mode: row.location_mode ?? "indoor",
        lat: row.lat ?? null,
        lng: row.lng ?? null,
        altitude: row.altitude ?? null,
        heading: row.heading ?? null,
        pin_x: asNumber(row.pin_x),
        pin_y: asNumber(row.pin_y),
        pin_z: asNumber(row.pin_z),
        required_role: row.required_role ?? "viewer",
        steward_contact: row.steward_contact ?? "",
        rules_json: row.rules_json ?? "[]",
        media_json: row.media_json ?? "[]",
        highlights_json: row.highlights_json ?? "[]",
        video_highlights: row.video_highlights ?? "[]",
        author_pubkey: row.author_pubkey ?? "",
        author_name: row.author_name ?? "",
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    case "wiki_revisions": {
      const snapshot =
        asString(row.snapshot_json) ||
        JSON.stringify({
          title: row.title,
          summary: row.summary,
          markdownBody: row.body_md,
        });
      return {
        id: row.id,
        page_id: row.page_id,
        version: asNumber(row.version, 1),
        snapshot_json: snapshot,
        author_pubkey: row.author_pubkey ?? row.editor_pubkey ?? "",
        author_name: row.author_name ?? row.editor_name ?? "",
        created_at: row.created_at,
      };
    }
    case "curator_actions": {
      const details = parseJsonObject(row.details_json) ?? {};
      return {
        id: row.id,
        action: row.action ?? row.action_type ?? details.action ?? "",
        target_type: row.target_type ?? details.target_type ?? "",
        target_id: row.target_id ?? details.target_id ?? row.page_id ?? "",
        target_name: row.target_name ?? details.target_name ?? "",
        reasoning: row.reasoning ?? details.reasoning ?? "",
        model_used: row.model_used ?? details.model_used ?? row.actor ?? "",
        created_at: row.created_at,
      };
    }
    case "inventory_categories":
      return {
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description ?? "",
        icon: row.icon ?? "box",
        color: row.color ?? "#d97706",
        sort_order: asNumber(row.sort_order),
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    case "inventory_items":
      return {
        id: row.id,
        category_id: row.category_id,
        room_id: row.room_id ?? null,
        name: row.name,
        icon: row.icon ?? "package",
        image_url: row.image_url ?? null,
        shelf_label: row.shelf_label ?? "",
        slot_order: asNumber(row.slot_order),
        quantity: asNumber(row.quantity, 1),
        status: row.status ?? "available",
        access_role: row.access_role ?? "Open to all",
        prerequisites: row.prerequisites ?? "",
        setup_notes: row.setup_notes ?? row.notes ?? "",
        linked_post_slug: row.linked_post_slug ?? null,
        description: row.description ?? "",
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    case "post_jobs": {
      const input = parseJsonObject(row.input_json) ?? {};
      return {
        id: row.id,
        mode: row.mode ?? row.kind ?? input.mode ?? "voice",
        status: row.status ?? "queued",
        stage: row.stage ?? "queued",
        progress: asNumber(row.progress),
        room_id: row.room_id ?? input.room_id ?? null,
        author_id: row.author_id ?? row.created_by ?? input.author_id ?? null,
        input_media_path: row.input_media_path ?? input.input_media_path ?? "",
        input_media_url: row.input_media_url ?? input.input_media_url ?? null,
        result_json: row.result_json ?? null,
        error_message: row.error_message ?? row.error ?? null,
        created_at: row.created_at,
        updated_at: row.updated_at,
        seen_at: row.seen_at ?? (asNumber(row.seen) ? row.updated_at : null),
      };
    }
    default: {
      const exhaustive: never = table;
      throw new Error(`Unhandled sync table: ${String(exhaustive)}`);
    }
  }
}

async function upsertNormalizedRow(
  client: PoolClient,
  table: SyncTable,
  sqliteRow: Record<string, unknown>,
): Promise<void> {
  const columns = await loadTableColumns(client, table);
  const mapped = sqliteRowToPgRow(table, sqliteRow);
  const entries = Object.entries(mapped).filter(([key]) => columns.has(key));
  if (entries.length === 0) {
    throw new Error(`No writable columns for ${table}`);
  }
  const names = entries.map(([key]) => quoteIdent(key));
  const placeholders = entries.map((_, index) => `$${index + 1}`);
  const updates = entries
    .filter(([key]) => key !== "id")
    .map(([key]) => `${quoteIdent(key)} = EXCLUDED.${quoteIdent(key)}`);
  const values = entries.map(([, value]) =>
    value !== null && typeof value === "object" ? JSON.stringify(value) : value,
  );
  await client.query(
    `INSERT INTO ${table} (${names.join(", ")})
     VALUES (${placeholders.join(", ")})
     ON CONFLICT (id) DO UPDATE SET ${updates.join(", ")}`,
    values,
  );
}

async function upsertJsonRow(
  client: PoolClient,
  table: SyncTable,
  id: string,
  row: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO ${table} (id, data, updated_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [id, JSON.stringify(row)],
  );
}

async function upsertSyncedRow(
  client: PoolClient,
  table: SyncTable,
  id: string,
  row: Record<string, unknown>,
): Promise<void> {
  if ((await tableShape(client, table)) === "json") {
    await upsertJsonRow(client, table, id, row);
    return;
  }
  await upsertNormalizedRow(client, table, row);
}

async function deleteSyncedRow(client: PoolClient, table: SyncTable, id: string): Promise<void> {
  await client.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
}

/** Pushes every currently-seeded local SQLite row to an empty Postgres once. */
async function pushInitialSeedToPg(db: SqliteLike, client: PoolClient): Promise<number> {
  // Make sure lazy seeders have run so starter taxonomy/inventory exist too.
  try {
    const dbModule = await import("./db");
    dbModule.getDb();
  } catch {
    // ignore
  }
  try {
    const curator = await import("./curator");
    curator.listCategories();
  } catch {
    // ignore
  }
  try {
    const inventory = await import("./inventory");
    inventory.listInventory();
  } catch {
    // ignore
  }
  try {
    const postJobs = await import("./post-jobs");
    postJobs.listPostJobs();
  } catch {
    // ignore
  }

  await client.query("BEGIN");
  try {
    for (const table of INSERT_ORDER) {
      let rows: Array<Record<string, unknown>> = [];
      try {
        rows = db.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, unknown>>;
      } catch {
        rows = [];
      }
      for (const row of rows) {
        const id = rowIdOf(row);
        if (!id) continue;
        await upsertSyncedRow(client, table, id, row);
      }
    }
    const version = await bumpPgVersion(client);
    await client.query("COMMIT");
    return version;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

function filterKnownColumns(db: SqliteLike, table: string, row: Record<string, unknown>): Record<string, unknown> {
  const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (column) => column.name,
  );
  const known = new Set(columns);
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (known.has(key)) filtered[key] = value;
  }
  return filtered;
}

/** Loads every row from Postgres into local SQLite inside one transaction. */
async function loadPgIntoLocal(db: SqliteLike, client: PoolClient): Promise<void> {
  const dataByTable = new Map<SyncTable, Array<Record<string, unknown>>>();
  for (const table of SYNC_TABLES) {
    const shape = await tableShape(client, table);
    const result =
      shape === "json"
        ? await client.query(`SELECT data FROM ${table}`)
        : await client.query(`SELECT * FROM ${table}`);
    const rows: Array<Record<string, unknown>> = [];
    for (const record of result.rows as Array<Record<string, unknown>>) {
      rows.push(pgRowToSqliteRow(table, record));
    }
    dataByTable.set(table, rows);
  }

  db.pragma("foreign_keys = OFF");
  const apply = db.transaction(() => {
    for (const table of DELETE_ORDER) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    for (const table of INSERT_ORDER) {
      const rows = dataByTable.get(table) ?? [];
      for (const rawRow of rows) {
        const row = filterKnownColumns(db, table, rawRow);
        const keys = Object.keys(row);
        if (keys.length === 0) continue;
        const columnsSql = keys.map((key) => `"${key}"`).join(", ");
        const placeholders = keys.map(() => "?").join(", ");
        db.prepare(`INSERT OR REPLACE INTO ${table} (${columnsSql}) VALUES (${placeholders})`).run(
          ...keys.map((key) => row[key] as never),
        );
      }
    }
  });
  try {
    apply();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

/**
 * Ensures local SQLite mirrors Postgres when DATABASE_URL is set.
 * - First run against an empty Postgres pushes local seed data up once.
 * - Otherwise, when Postgres sync version is newer, all tables are loaded
 *   into local SQLite in a single transaction.
 */
export async function ensurePgHydrated(): Promise<void> {
  if (!isPostgresEnabled()) return;
  let dbModule: typeof import("./db");
  try {
    dbModule = await import("./db");
  } catch {
    return;
  }
  const db = dbModule.getDb() as unknown as SqliteLike;
  const state = getLocalState(db as unknown as object);
  if (state.syncing) {
    try {
      await state.syncing;
    } catch {
      // Local SQLite remains usable if Postgres is temporarily unreachable.
    }
    return;
  }

  const run = async () => {
    await ensurePgSchema();
    const pool = getPgPool();
    if (!pool) return;
    const client = await pool.connect();
    try {
      ensureLocalTables(db);
      const pgVersion = await readPgVersion(client);

      if (pgVersion === 0) {
        const empty = await pgTablesEmpty(client);
        if (empty) {
          const version = await pushInitialSeedToPg(db, client);
          state.hydrated = true;
          state.version = version;
          return;
        }
        // Rows exist without a version marker: treat as version 1 and load.
        await loadPgIntoLocal(db, client);
        state.hydrated = true;
        state.version = 1;
        await bumpPgVersion(client);
        return;
      }

      if (!state.hydrated || pgVersion > state.version) {
        await loadPgIntoLocal(db, client);
        state.hydrated = true;
        state.version = pgVersion;
      }
    } finally {
      client.release();
    }
  };

  state.syncing = run();
  try {
    await state.syncing;
  } catch (error) {
    console.warn(
      "[pg] hydration skipped:",
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    state.syncing = null;
  }
}

/** Queues a row upsert to be persisted to Postgres on the next flush. */
export function syncTableRowToPg(table: SyncTable, row: Record<string, unknown> | undefined | null): void {
  if (!isPostgresEnabled() || !row) return;
  const id = rowIdOf(row);
  if (!id) return;
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    sanitized[key] = value === undefined ? null : value;
  }
  getQueue().push({ type: "upsert", table, id, row: sanitized });
  scheduleAutoFlush();
}

/** Queues a row delete to be persisted to Postgres on the next flush. */
export function deleteTableRowFromPg(table: SyncTable, id: string | number): void {
  if (!isPostgresEnabled()) return;
  if (id === undefined || id === null) return;
  getQueue().push({ type: "delete", table, id: String(id) });
  scheduleAutoFlush();
}

/** Convenience helper used by modules that already hold a SQLite row snapshot. */
export function syncTableRowById(
  db: { prepare(sql: string): { get(...params: unknown[]): unknown } },
  table: SyncTable,
  id: string | number,
): void {
  if (!isPostgresEnabled()) return;
  try {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (row && typeof row === "object") {
      syncTableRowToPg(table, row as Record<string, unknown>);
    }
  } catch {
    // ignore malformed/missing tables
  }
}

function scheduleAutoFlush(): void {
  if (!isPostgresEnabled()) return;
  const g = globals();
  if (g.__openbelfryPgAutoFlush) return;
  if (typeof setTimeout !== "function") return;
  const timer = setTimeout(() => {
    g.__openbelfryPgAutoFlush = undefined;
    void flushPgWrites().catch(() => undefined);
  }, 0);
  if (typeof (timer as { unref?: () => void }).unref === "function") {
    (timer as { unref: () => void }).unref();
  }
  g.__openbelfryPgAutoFlush = timer;
}

/**
 * Drains every queued Postgres write in a single transaction and bumps
 * sync_meta.version. API routes await this before returning so serverless
 * instances persist all writes to Supabase Postgres.
 *
 * When Postgres is configured, write failures are thrown so callers can
 * return 500 instead of reporting a successful publish.
 */
export async function flushPgWrites(): Promise<void> {
  if (!isPostgresEnabled()) return;
  const g = globals();
  const run = async (): Promise<void> => {
    const queue = getQueue();
    if (queue.length === 0) return;
    const ops = queue.splice(0, queue.length);
    try {
      await ensurePgSchema();
      const pool = getPgPool();
      if (!pool) {
        throw new Error("Postgres pool unavailable");
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const op of ops) {
          if (!isSyncTable(op.table)) continue;
          if (op.type === "upsert") {
            await upsertSyncedRow(client, op.table, op.id, op.row);
          } else {
            await deleteSyncedRow(client, op.table, op.id);
          }
        }
        const newVersion = await bumpPgVersion(client);
        await client.query("COMMIT");
        try {
          const { getDb } = await import("./db");
          const state = getLocalState(getDb() as unknown as object);
          state.hydrated = true;
          state.version = newVersion;
        } catch {
          // ignore
        }
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      getQueue().unshift(...ops);
      const message = error instanceof Error ? error.message : String(error);
      console.warn("[pg] flushPgWrites failed:", message);
      throw error instanceof Error ? error : new Error(message);
    }
  };

  const previous = g.__openbelfryPgFlushChain ?? Promise.resolve();
  const next = previous.then(run, run);
  g.__openbelfryPgFlushChain = next.then(
    () => undefined,
    () => undefined,
  );
  await next;
}

/** Resets cached Postgres pool state (used by tests). */
export function resetPgState(): void {
  const g = globals();
  const pool = g.__openbelfryPgPool;
  g.__openbelfryPgPool = undefined;
  g.__openbelfryPgPoolUrl = undefined;
  g.__openbelfryPgSchemaReady = undefined;
  g.__openbelfryPgSchemaPool = undefined;
  g.__openbelfryPgQueue = [];
  g.__openbelfryPgFlushChain = undefined;
  g.__openbelfryPgLocalStates = new WeakMap();
  g.__openbelfryPgTableShapes = new Map();
  g.__openbelfryPgTableColumns = new Map();
  if (g.__openbelfryPgAutoFlush) {
    clearTimeout(g.__openbelfryPgAutoFlush);
    g.__openbelfryPgAutoFlush = undefined;
  }
  if (pool) void pool.end().catch(() => undefined);
}
