import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as wikiPost } from "@/app/api/wiki/route";
import { closeDb, getWikiPageBySlug } from "@/lib/db";
import { createDemoSession } from "@/lib/demo-data";
import {
  ensurePgHydrated,
  flushPgWrites,
  pgRowToSqliteRow,
  resetPgState,
  sqliteRowToPgRow,
  syncTableRowToPg,
} from "@/lib/pg";
import { SESSION_COOKIE_NAME, sealSession } from "@/lib/session";

type Row = Record<string, unknown>;

const LIVE_COLUMNS: Record<string, string[]> = {
  sync_meta: ["key", "version", "updated_at"],
  hub_users: [
    "id",
    "email",
    "name",
    "avatar_url",
    "auth_provider",
    "role",
    "approved",
    "last_seen_at",
    "created_at",
    "updated_at",
  ],
  rooms: [
    "id",
    "slug",
    "name",
    "floor",
    "description",
    "location_mode",
    "x",
    "y",
    "z",
    "lat",
    "lng",
    "color",
    "capacity",
    "amenities_json",
    "created_at",
    "updated_at",
  ],
  categories: [
    "id",
    "slug",
    "name",
    "description",
    "icon",
    "color",
    "parent_id",
    "sort_order",
    "created_at",
    "updated_at",
  ],
  wiki_pages: [
    "id",
    "slug",
    "title",
    "summary",
    "body_md",
    "category",
    "category_id",
    "entry_type",
    "parent_slug",
    "room_id",
    "tags_json",
    "media_json",
    "highlights_json",
    "required_role",
    "author_name",
    "author_email",
    "author_pubkey",
    "status",
    "pinned",
    "event_start",
    "event_end",
    "event_location",
    "created_at",
    "updated_at",
  ],
  wiki_revisions: [
    "id",
    "page_id",
    "title",
    "body_md",
    "summary",
    "editor_name",
    "editor_pubkey",
    "change_note",
    "created_at",
  ],
  curator_actions: [
    "id",
    "page_id",
    "page_slug",
    "action_type",
    "details_json",
    "actor",
    "created_at",
  ],
  inventory_categories: [
    "id",
    "slug",
    "name",
    "description",
    "icon",
    "sort_order",
    "created_at",
    "updated_at",
  ],
  inventory_items: [
    "id",
    "slug",
    "name",
    "category_id",
    "room_id",
    "description",
    "quantity",
    "condition",
    "status",
    "image_url",
    "tags_json",
    "notes",
    "created_at",
    "updated_at",
  ],
  post_jobs: [
    "id",
    "kind",
    "status",
    "title",
    "progress",
    "stage",
    "input_json",
    "result_json",
    "error",
    "seen",
    "created_by",
    "created_at",
    "updated_at",
  ],
};

class FakeNormalizedPg {
  tables = new Map<string, Map<string, Row>>();
  columns = new Map<string, Set<string>>();
  failWrites = false;

  constructor() {
    for (const [table, cols] of Object.entries(LIVE_COLUMNS)) {
      this.columns.set(table, new Set(cols));
      this.tables.set(table, new Map());
    }
  }

  private table(name: string): Map<string, Row> {
    let rows = this.tables.get(name);
    if (!rows) {
      rows = new Map();
      this.tables.set(name, rows);
    }
    return rows;
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: Row[]; rowCount: number }> {
    const text = sql.replace(/\s+/g, " ").trim();
    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(text)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^CREATE /i.test(text) || /^CREATE INDEX/i.test(text)) {
      return { rows: [], rowCount: 0 };
    }
    const alter = text.match(
      /^ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS (\w+)/i,
    );
    if (alter) {
      const table = alter[1];
      const column = alter[2];
      const cols = this.columns.get(table) ?? new Set<string>();
      cols.add(column);
      this.columns.set(table, cols);
      return { rows: [], rowCount: 0 };
    }
    if (/FROM information_schema.columns/i.test(text)) {
      const table = String(params[0] ?? text.match(/table_name = '(\w+)'/)?.[1] ?? "");
      const cols = [...(this.columns.get(table) ?? [])].map((column_name) => ({ column_name }));
      return { rows: cols, rowCount: cols.length };
    }
    const selectVersion = text.match(/^SELECT version FROM sync_meta WHERE key = \$1$/i);
    if (selectVersion) {
      const row = this.table("sync_meta").get(String(params[0]));
      return { rows: row ? [{ version: row.version }] : [], rowCount: row ? 1 : 0 };
    }
    const selectOne = text.match(/^SELECT 1 FROM (\w+) LIMIT 1$/i);
    if (selectOne) {
      const rows = [...this.table(selectOne[1]).values()];
      return { rows: rows.length ? [{ "?column?": 1 }] : [], rowCount: rows.length ? 1 : 0 };
    }
    const selectAll = text.match(/^SELECT \* FROM (\w+)$/i);
    if (selectAll) {
      const rows = [...this.table(selectAll[1]).values()];
      return { rows, rowCount: rows.length };
    }
    const selectData = text.match(/^SELECT data FROM (\w+)$/i);
    if (selectData) {
      const rows = [...this.table(selectData[1]).values()].map((row) => ({ data: row.data }));
      return { rows, rowCount: rows.length };
    }
    if (/^INSERT INTO sync_meta/i.test(text)) {
      if (this.failWrites) throw new Error('column "data" of relation "wiki_pages" does not exist');
      const key = String(params[0] ?? "global");
      const existing = this.table("sync_meta").get(key);
      if (/DO NOTHING/i.test(text)) {
        if (!existing) this.table("sync_meta").set(key, { key, version: 0, updated_at: new Date().toISOString() });
        return { rows: [], rowCount: existing ? 0 : 1 };
      }
      const nextVersion = existing ? Number(existing.version ?? 0) + 1 : 1;
      const row = { key, version: nextVersion, updated_at: new Date().toISOString() };
      this.table("sync_meta").set(key, row);
      return { rows: [{ version: nextVersion }], rowCount: 1 };
    }
    const insert = text.match(/^INSERT INTO (\w+) \(([^)]+)\) VALUES/i);
    if (insert) {
      if (this.failWrites) {
        throw new Error(`column "data" of relation "${insert[1]}" does not exist`);
      }
      const table = insert[1];
      const cols = insert[2].split(",").map((part) => part.replace(/"/g, "").trim());
      const row: Row = {};
      cols.forEach((col, index) => {
        const raw = params[index];
        if (col === "sqlite_row" && typeof raw === "string") {
          try {
            row[col] = JSON.parse(raw) as unknown;
          } catch {
            row[col] = raw;
          }
        } else {
          row[col] = raw;
        }
      });
      const id = String(row.id);
      this.table(table).set(id, { ...(this.table(table).get(id) ?? {}), ...row });
      return { rows: [row], rowCount: 1 };
    }
    const del = text.match(/^DELETE FROM (\w+) WHERE id = \$1$/i);
    if (del) {
      if (this.failWrites) throw new Error("delete failed");
      this.table(del[1]).delete(String(params[0]));
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unhandled fake SQL: ${text}`);
  }
}

const fakePg = new FakeNormalizedPg();

vi.mock("pg", async () => {
  const actual = await vi.importActual<typeof import("pg")>("pg");
  class FakePool {
    on(): this {
      return this;
    }
    async connect() {
      return {
        query: (sql: string, params?: unknown[]) => fakePg.query(sql, params),
        release() {},
      };
    }
    async query(sql: string, params?: unknown[]) {
      return fakePg.query(sql, params);
    }
    async end() {}
  }
  return { ...actual, Pool: FakePool };
});

const SECRET = "pg-sync-test-secret-0123456789abcdef0123456789abcd";
const BASE = "http://localhost:3000";

function editorCookie(): string {
  const session = { ...createDemoSession("valleyofthecommons.com"), hubRole: "editor" as const };
  return `${SESSION_COOKIE_NAME}=${sealSession(session)}`;
}

function makeWikiPost(title: string): NextRequest {
  return new NextRequest(new URL("/api/wiki", BASE), {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      cookie: editorCookie(),
    },
    body: JSON.stringify({
      title,
      summary: "Synced post",
      markdownBody: "Hello from normalized postgres.",
      categoryId: "cat-venue-location",
      roomId: "commons-hub",
      entryType: "post",
    }),
  });
}

beforeEach(() => {
  fakePg.failWrites = false;
  fakePg.tables.forEach((rows) => rows.clear());
  for (const [table, cols] of Object.entries(LIVE_COLUMNS)) {
    fakePg.columns.set(table, new Set(cols));
  }
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DOMAIN", "valleyofthecommons.com");
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");
  vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GROQ_API_KEY", "");
  vi.stubEnv("DATABASE_URL", "postgresql://user:pass@localhost:5432/postgres?sslmode=disable");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-pgsync-"));
  vi.stubEnv("DATA_DIR", dir);
  closeDb();
  resetPgState();
});

afterEach(() => {
  resetPgState();
  closeDb();
  const dir = process.env.DATA_DIR;
  if (dir && dir.includes("hub-wiki-pgsync-")) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("normalized Postgres column mapping", () => {
  it("maps wiki_pages.markdown_body to body_md and back", () => {
    const sqlite = {
      id: "page-1",
      slug: "hello-world",
      title: "Hello",
      summary: "Summary",
      markdown_body: "# Body",
      category: "general",
      status: "published",
      created_at: "2026-12-24T00:00:00.000Z",
      updated_at: "2026-12-24T00:00:00.000Z",
    };
    const pg = sqliteRowToPgRow("wiki_pages", sqlite);
    expect(pg.body_md).toBe("# Body");
    expect(pg.markdown_body).toBeUndefined();
    const roundTrip = pgRowToSqliteRow("wiki_pages", {
      ...pg,
      sqlite_row: undefined,
      body_md: "# Body",
    });
    expect(roundTrip.markdown_body).toBe("# Body");
  });

  it("maps post_jobs, rooms, revisions, curator, and inventory without dropping ids", () => {
    expect(sqliteRowToPgRow("post_jobs", { id: "job-1", mode: "voice", status: "queued", stage: "queued", created_at: "t", updated_at: "t", input_media_path: "/tmp/a.wav" }).kind).toBe("voice");
    expect(sqliteRowToPgRow("rooms", { id: "commons-hub", name: "Commons Hub", floor: 0, zone_type: "indoor" }).slug).toBe("commons-hub");
    expect(sqliteRowToPgRow("wiki_revisions", { id: 3, page_id: "page-1", version: 2, snapshot_json: JSON.stringify({ title: "T", markdownBody: "B" }), author_name: "Ada", created_at: "t" }).body_md).toBe("B");
    expect(sqliteRowToPgRow("curator_actions", { id: "act-1", action: "classify", target_type: "page", target_id: "page-1", target_name: "T", reasoning: "r", model_used: "m", created_at: "t" }).action_type).toBe("classify");
    expect(sqliteRowToPgRow("inventory_items", { id: "item-1", name: "Drill", category_id: "cat-1", created_at: "t", updated_at: "t" }).slug).toContain("drill");
    expect(pgRowToSqliteRow("post_jobs", { id: "job-1", kind: "video", status: "ready", stage: "done", progress: 100, error: null, created_at: "t", updated_at: "t" }).mode).toBe("video");
  });
});

describe("normalized Postgres persistence", () => {
  it("writes wiki pages to body_md and hydrates them back into SQLite", async () => {
    await ensurePgHydrated();
    const sqlitePage = {
      id: "page-live-1",
      slug: "normalized-sync-post",
      title: "Normalized Sync Post",
      summary: "Stored in body_md",
      markdown_body: "Persisted markdown",
      category: "general",
      status: "published",
      entry_type: "post",
      related_slugs: "[]",
      required_role: "viewer",
      steward_contact: "",
      rules_json: "[]",
      media_json: "[]",
      highlights_json: "[]",
      video_highlights: "[]",
      author_pubkey: "",
      author_name: "Editor",
      created_at: "2026-12-24T07:38:33.000Z",
      updated_at: "2026-12-24T07:38:33.000Z",
      location_mode: "indoor",
      pin_x: 0,
      pin_y: 0,
      pin_z: 0,
    };
    syncTableRowToPg("wiki_pages", sqlitePage);
    await flushPgWrites();

    const stored = [...(fakePg.tables.get("wiki_pages")?.values() ?? [])].find(
      (row) => row.slug === "normalized-sync-post",
    );
    expect(stored?.body_md).toBe("Persisted markdown");
    expect(stored?.data).toBeUndefined();
    const meta = fakePg.tables.get("sync_meta")?.get("global");
    expect(Number(meta?.version)).toBeGreaterThan(0);

    closeDb();
    resetPgState();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-pgsync-"));
    vi.stubEnv("DATA_DIR", dir);
    await ensurePgHydrated();
    const hydrated = getWikiPageBySlug("normalized-sync-post");
    expect(hydrated?.title).toBe("Normalized Sync Post");
    expect(hydrated?.markdownBody).toBe("Persisted markdown");
  });

  it("propagates Postgres write failures from flushPgWrites", async () => {
    await ensurePgHydrated();
    fakePg.failWrites = true;
    syncTableRowToPg("wiki_pages", {
      id: "page-fail",
      slug: "fail-post",
      title: "Fail",
      markdown_body: "x",
      category: "general",
      created_at: "t",
      updated_at: "t",
    });
    await expect(flushPgWrites()).rejects.toThrow(/does not exist|Postgres/i);
  });

  it("returns 500 from POST /api/wiki when Postgres persistence fails", async () => {
    await ensurePgHydrated();
    fakePg.failWrites = true;
    const response = await wikiPost(makeWikiPost("Should Not Publish"));
    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("create_failed");
  });
});

describe("page hydration", () => {
  const PAGE_FILES = [
    "src/app/page.tsx",
    "src/app/create/page.tsx",
    "src/app/dashboard/page.tsx",
    "src/app/timeline/page.tsx",
    "src/app/rooms/page.tsx",
    "src/app/inventory/page.tsx",
    "src/app/categories/[slug]/page.tsx",
    "src/app/wiki/[slug]/page.tsx",
    "src/app/wiki/[slug]/edit/page.tsx",
  ];

  it("calls ensurePgHydrated on server pages that read wiki data", () => {
    for (const file of PAGE_FILES) {
      const source = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      expect(source, file).toContain("ensurePgHydrated");
      expect(source, file).toMatch(/await ensurePgHydrated\(\)/);
    }
  });

  it("hydrates a remote wiki page into SQLite before slug lookup", async () => {
    fakePg.tables.get("wiki_pages")?.set("page-remote", {
      id: "page-remote",
      slug: "remote-only-post",
      title: "Remote Only Post",
      summary: "From another instance",
      body_md: "Loaded via hydration",
      category: "general",
      status: "published",
      entry_type: "post",
      created_at: "2026-12-24T07:38:33.000Z",
      updated_at: "2026-12-24T07:38:33.000Z",
      sqlite_row: {
        id: "page-remote",
        slug: "remote-only-post",
        title: "Remote Only Post",
        summary: "From another instance",
        markdown_body: "Loaded via hydration",
        category: "general",
        status: "published",
        entry_type: "post",
        related_slugs: "[]",
        required_role: "viewer",
        steward_contact: "",
        rules_json: "[]",
        media_json: "[]",
        highlights_json: "[]",
        video_highlights: "[]",
        author_pubkey: "",
        author_name: "Editor",
        created_at: "2026-12-24T07:38:33.000Z",
        updated_at: "2026-12-24T07:38:33.000Z",
        location_mode: "indoor",
        pin_x: 0,
        pin_y: 0,
        pin_z: 0,
      },
    });
    fakePg.columns.get("wiki_pages")?.add("sqlite_row");
    fakePg.tables.get("sync_meta")?.set("global", {
      key: "global",
      version: 4,
      updated_at: new Date().toISOString(),
    });

    expect(getWikiPageBySlug("remote-only-post")).toBeNull();
    await ensurePgHydrated();
    expect(getWikiPageBySlug("remote-only-post")?.markdownBody).toBe("Loaded via hydration");
  });
});

describe("sqlite-only mode", () => {
  it("keeps ensurePgHydrated and flushPgWrites as no-ops without DATABASE_URL", async () => {
    resetPgState();
    vi.stubEnv("DATABASE_URL", "");
    await expect(ensurePgHydrated()).resolves.toBeUndefined();
    await expect(flushPgWrites()).resolves.toBeUndefined();
  });
});
