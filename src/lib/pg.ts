import { Pool, type PoolClient, type PoolConfig } from "pg";

/**
 * Supabase Postgres persistence layer.
 *
 * When DATABASE_URL is set, every SQLite write is queued and mirrored to
 * Postgres, and cold-started serverless instances hydrate local SQLite from
 * Postgres before serving reads. When DATABASE_URL is unset (local dev/tests)
 * every helper here is a no-op so the app behaves exactly like before.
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

/** Ensures all Postgres tables exist (idempotent). */
export async function ensurePgSchema(): Promise<void> {
  if (!isPostgresEnabled()) return;
  const pool = getPgPool();
  if (!pool) return;
  const g = globals();
  if (g.__openbelfryPgSchemaReady && g.__openbelfryPgSchemaPool === pool) {
    return g.__openbelfryPgSchemaReady;
  }

  const ready = (async () => {
    const genericTables = SYNC_TABLES.map(
      (table) =>
        `CREATE TABLE IF NOT EXISTS ${table} (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );`,
    ).join("\n");

    const ddl = `
      CREATE TABLE IF NOT EXISTS hub_users (
        id TEXT PRIMARY KEY,
        email TEXT,
        name TEXT NOT NULL DEFAULT '',
        avatar_url TEXT,
        auth_provider TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'member',
        approved BOOLEAN NOT NULL DEFAULT FALSE,
        last_seen_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hub_users_email ON hub_users (email);
      CREATE TABLE IF NOT EXISTS sync_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      ${genericTables}
    `;

    const client = await pool.connect();
    try {
      await client.query(ddl);
    } finally {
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
  const result = await client.query(
    "SELECT value FROM sync_meta WHERE key = 'version'",
  );
  const raw = result.rows[0]?.value;
  const parsed = Number.parseInt(String(raw ?? "0"), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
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
        await client.query(
          `INSERT INTO ${table} (id, data, updated_at) VALUES ($1, $2::jsonb, now())
           ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
          [id, JSON.stringify(row)],
        );
      }
    }
    await client.query(
      `INSERT INTO sync_meta (key, value) VALUES ('version', '1')
       ON CONFLICT (key) DO UPDATE SET value = CASE
         WHEN COALESCE(NULLIF(sync_meta.value, ''), '0')::bigint < 1 THEN '1'
         ELSE sync_meta.value
       END`,
    );
    await client.query("COMMIT");
    return 1;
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
    const result = await client.query(`SELECT data FROM ${table}`);
    const rows: Array<Record<string, unknown>> = [];
    for (const record of result.rows as Array<{ data?: unknown }>) {
      const data = record.data;
      if (data && typeof data === "object" && !Array.isArray(data)) {
        rows.push(data as Record<string, unknown>);
      } else if (typeof data === "string") {
        try {
          const parsed: unknown = JSON.parse(data);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            rows.push(parsed as Record<string, unknown>);
          }
        } catch {
          // skip malformed row
        }
      }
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
        await client.query(
          `INSERT INTO sync_meta (key, value) VALUES ('version', '1')
           ON CONFLICT (key) DO NOTHING`,
        );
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
 */
export async function flushPgWrites(): Promise<void> {
  if (!isPostgresEnabled()) return;
  const g = globals();
  const run = async (): Promise<void> => {
    const queue = getQueue();
    if (queue.length === 0) return;
    const ops = queue.splice(0, queue.length);
    await ensurePgSchema();
    const pool = getPgPool();
    if (!pool) return;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const op of ops) {
        if (!isSyncTable(op.table)) continue;
        if (op.type === "upsert") {
          await client.query(
            `INSERT INTO ${op.table} (id, data, updated_at) VALUES ($1, $2::jsonb, now())
             ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
            [op.id, JSON.stringify(op.row)],
          );
        } else {
          await client.query(`DELETE FROM ${op.table} WHERE id = $1`, [op.id]);
        }
      }
      const bump = await client.query(
        `INSERT INTO sync_meta (key, value) VALUES ('version', '1')
         ON CONFLICT (key) DO UPDATE SET value =
           (COALESCE(NULLIF(sync_meta.value, ''), '0')::bigint + 1)::text
         RETURNING value`,
      );
      await client.query("COMMIT");
      const newVersion = Number.parseInt(String(bump.rows[0]?.value ?? ""), 10);
      if (Number.isFinite(newVersion)) {
        try {
          const { getDb } = await import("./db");
          const state = getLocalState(getDb() as unknown as object);
          state.hydrated = true;
          state.version = newVersion;
        } catch {
          // ignore
        }
      }
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      console.warn(
        "[pg] flushPgWrites failed:",
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      client.release();
    }
  };

  const previous = g.__openbelfryPgFlushChain ?? Promise.resolve();
  const next = previous.then(run, run).catch(() => undefined);
  g.__openbelfryPgFlushChain = next;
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
  if (pool) void pool.end().catch(() => undefined);
}
