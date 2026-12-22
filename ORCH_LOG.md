# ORCH_LOG — OpenBelfry Hub Wiki

## Milestone 1 — Backend, Auth/RBAC, SQLite + Qdrant, APIs

Status: **complete** (`npm run typecheck` exits 0; existing starter test suite: 84/84 passing).

### Dependencies & Config

- `package.json` renamed to `openbelfry-hub-wiki` with the Hub Wiki description.
- Added `better-sqlite3`, `three`, `@types/better-sqlite3`, `@types/three`.
- `.gitignore` ignores `data/`, `.env`, `.env.local`, `node_modules/`, `.next/`, `*.db`, `*.db-wal`, `*.db-shm`.
- `next.config.ts`:
  - `Permissions-Policy: camera=(self), microphone=(self), geolocation=(self)`
  - `images: { unoptimized: true }`
  - `serverExternalPackages: ["better-sqlite3"]`
- Removed starter-only `VIDEO_WALKTHROUGH.md`.
- `.env.example` documents `BELFRY_ORIGIN`, `DATA_DIR`, `QDRANT_URL`, `GEMINI_API_KEY`, and the `openbelfry-hub-wiki` client id.

### Auth + RBAC

- Real Sign in with Belfry OAuth PKCE flow kept intact (`/.well-known/belfry.json`, `/connect/authorize`, `/connect/token`, `/api/v1/me`).
- `BELFRY_ORIGIN` env var (via `getBelfryOrigin()` / `getBelfryOriginOverride()` in `src/lib/config.ts`) overrides the default `https://belfry.valleyofthecommons.com` origin and allows `http://` origins (e.g. `http://127.0.0.1:8180`) for local OpenBelfry discovery/auth/token/me calls. `NEXT_PUBLIC_BELFRY_DOMAIN` continues to work unchanged.
- `BelfrySession.hubRole?: "viewer" | "member" | "host" | "admin"` added to `src/lib/types.ts`; session cookie validation accepts the optional field.
- `src/lib/rbac.ts`: `HubRole`, `getSessionRole` (`dev@belfry.local` → admin, explicit `hubRole`, steward → host, member → member, else viewer), `canEditWiki` (member/host/admin), `canManageRooms` (host/admin).
- `POST /api/auth/demo` accepts optional JSON `{ role }` when demo mode is enabled (validates role; 400 on invalid role).
- `GET /api/auth/session` returns `{ authenticated, role, canEdit, canManageRooms, user, belfryOrigin, demoEnabled }`.

### SQLite (`src/lib/db.ts`)

- `better-sqlite3` at `${DATA_DIR || cwd/data}/wiki.db`; auto-creates `data/` and `data/uploads/`; WAL mode + foreign keys.
- Tables: `rooms`, `wiki_pages`, `wiki_revisions` with the specified columns and indexes.
- Seeds 5 Hack the Hub rooms (`main-hall`, `hardware-lab`, `kitchen-coffee`, `quiet-coworking`, `outdoor-courtyard`) when `rooms` is empty.
- Seeds 5 rich wiki pages with revision v1 (`espresso-machine-coffee-bar`, `hardware-lab-soldering-3d-printers`, `main-hall-av-demo-stage`, `quiet-coworking-focus-rules`, `courtyard-bikes-and-sunset-bbq`) when `wiki_pages` is empty.
- Typed CRUD exported for rooms (`listRooms`, `getRoom`, `createRoom`, `updateRoom`), pages (`listWikiPages`, `getWikiPageBySlug`, `getWikiPageById`, `createWikiPage`, `updateWikiPage`), revisions (`listWikiRevisions`, `getWikiRevision`), plus `getDbStats` / `closeDb`.

### Qdrant (`src/lib/qdrant.ts`)

- Native `fetch` against `QDRANT_URL` (default `http://127.0.0.1:6333`).
- Collections `wiki_entries` and `hub_anchors` with 768-dim Cosine vectors.
- `embedText`: Gemini `text-embedding-004` when `GEMINI_API_KEY` is set; deterministic local 768-dim hash embedding (word tokens + character 3-grams, L2-normalized) otherwise or on error.
- Deterministic SHA-256-derived UUID point IDs from `page.id`.
- Exports `ensureQdrantCollections`, `upsertWikiPageInQdrant`, `syncAllPagesToQdrant`, `searchWikiEntries`, `checkQdrantHealth`, plus `countWikiEntries` and `deterministicUuid` / `localEmbedding`.

### API Routes

| Route | Methods | Notes |
| --- | --- | --- |
| `/api/health` | GET | SQLite + Qdrant status; lazy-syncs seeded pages when collection empty/behind; always 200 JSON. |
| `/api/rooms` | GET, POST | POST host/admin only. |
| `/api/rooms/[id]` | GET, PATCH | PATCH host/admin; supports `scan_glb_url`, coordinates, name, description, etc. |
| `/api/wiki` | GET, POST | GET filters `?category=`, `?room_id=`, `?status=`; POST member+ creates page + revision v1 + Qdrant upsert. |
| `/api/wiki/[slug]` | GET, PATCH | PATCH member+ updates page + new revision + Qdrant upsert. |
| `/api/wiki/[slug]/revisions` | GET | Revision history. |
| `/api/search` | GET | `?q=`, `?category=`, `?room_id=`; Qdrant semantic search (lazy sync if empty) enriched from SQLite; falls back to SQLite LIKE search with `source: "sqlite-fallback"` vs `"qdrant"`. |
| `/api/uploads` | POST | Member+; saves image/video/.glb to `DATA_DIR/uploads`; returns `{ url, filename, mimeType, size }`. |
| `/api/uploads/[filename]` | GET, HEAD | Safe filename validation; streams with Content-Type and HTTP Range 206 support. |
| `/api/video/analyze` | POST | Member+; multipart `video` + optional `sensors` JSON; saves video; ffprobe duration/GPS; Gemini `gemini-2.5-flash` strict JSON analysis when key set, else structured fallback draft with `aiMode: "fallback"` and notice; ffmpeg keyframe thumbnails attached as `thumbnail_url`. |

### Shared helpers added

- `src/lib/api-helpers.ts` — auth/role lookup, JSON body helpers, validation/number/string helpers, `slugify`.
- `src/lib/wiki-input.ts` — shared wiki page body parsing/normalization for POST and PATCH.

### Verification

- `npm run typecheck` → `tsc --noEmit` exits 0.
- `npx vitest run` → 4 test files, 84 tests passing.
