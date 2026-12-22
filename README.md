# OpenBelfry Hub Wiki

A clean, Belfry-authenticated community wiki for physical spaces — a hub — built with Next.js, shadcn/ui, and an editorial light theme.

## Features

- **3-column wiki shell** — sticky 56px top bar, fixed 260px left sidebar with collapsible category navigation, and a centered reading column.
- **Standard wiki pages** — Main Page directory, breadcrumbs, Read / Edit / History tabs, Wikipedia-style quick-facts infobox, sticky Contents table of contents, and revision snapshots.
- **Command search** — `⌘K` / `Ctrl+K` opens a dialog with debounced semantic search via `GET /api/search?q=` (Qdrant with deterministic local embeddings, falling back to SQLite search).
- **Simple editing** — member+ editors with title, summary, metadata grid, rules list, Markdown Write / Preview tabs, and photo/file attachment uploads via `POST /api/uploads`.
- **Spaces directory** — clean table of rooms and outdoor zones; hosts/admins can add or edit spaces (name, floor, type, description).
- **Sign in with Belfry + RBAC** — real OAuth 2.0 PKCE against Belfry, with optional local demo sessions (`viewer` / `member` / `host` / `admin`). Members+ edit pages; hosts/admins manage spaces.
- **SQLite storage** — rooms, wiki pages, and revision history in `DATA_DIR/wiki.db`; uploads in `DATA_DIR/uploads`.
- **No external font fetches** — clean system-ui / Inter CSS font stack so Docker builds work offline.

## Quickstart with Docker Compose

**Prerequisites:** Docker Engine with the Compose plugin.

```bash
cp .env.example .env    # optional; Compose already sets the env below
docker compose up --build -d
```

- App: **http://127.0.0.1:8182**
- API health (SQLite + Qdrant): **http://127.0.0.1:8182/api/health**
- Containers: `openbelfry-hub-wiki` and `openbelfry-hub-wiki-qdrant`
- Data persists in the named volumes `wiki_data` (`/data`) and `qdrant_data`.

The compose stack runs with `NEXT_PUBLIC_BELFRY_DEMO_MODE=true`, so the **Sign in with Belfry** menu in the top bar offers compact **Local demo** options (`Member` / `Host` / `Admin`) for exploring without a Belfry account. Use `docker compose logs -f hub-wiki` to follow startup and `docker compose down` to stop.

### Sign in with a local Belfry

By default the stack authenticates against `https://belfry.valleyofthecommons.com`. To use a Belfry running locally (e.g. OpenBelfry on port 8180), edit `docker-compose.yml`:

```yaml
environment:
  BELFRY_ORIGIN: http://127.0.0.1:8180
```

`NEXT_PUBLIC_APP_URL` (`http://127.0.0.1:8182`) is baked into the image at build time and must match the redirect URI registered with Belfry (`<origin>/api/auth/callback`). If you change it or other `NEXT_PUBLIC_*` values, rebuild with `docker compose up --build -d`. For a production deployment, also replace `SESSION_SECRET` with `openssl rand -hex 32`.

### Optional Gemini embeddings

Compose leaves `GEMINI_API_KEY` empty, which uses deterministic local embeddings for search. Set the key to enable Gemini embeddings (`text-embedding-004`):

```yaml
environment:
  GEMINI_API_KEY: your-key-here
```

Then restart: `docker compose up -d`.

## Local development (without Docker)

**Prerequisites:** Node.js 20.9+ (tested on Node 22) and npm. Qdrant is optional for development; search falls back to SQLite.

```bash
cp .env.example .env.local
openssl rand -hex 32   # paste into SESSION_SECRET
npm install
npm run dev
```

Open **http://localhost:3000**. To use Qdrant locally, start one on port 6333 (or run `docker compose up -d qdrant`) and keep `QDRANT_URL=http://127.0.0.1:6333`. For local Belfry set `BELFRY_ORIGIN=http://127.0.0.1:8180` in `.env.local`.

Other scripts:

```bash
npm run typecheck
npm test          # vitest run (84 tests)
npm run lint
npm run build && npm start
```

## Environment variables

| Variable | Compose value | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_BELFRY_DOMAIN` | `valleyofthecommons.com` | Community domain for `/.well-known/belfry.json` discovery. |
| `NEXT_PUBLIC_APP_URL` | `http://127.0.0.1:8182` | Public app origin; baked at build time. Must match Belfry `redirect_uri`. |
| `BELFRY_ORIGIN` | `https://belfry.valleyofthecommons.com` | Explicit Belfry origin; use `http://127.0.0.1:8180` for local OpenBelfry. |
| `NEXT_PUBLIC_BELFRY_DEMO_MODE` | `true` | Enables compact Local demo sign-in options; baked at build time. |
| `BELFRY_CLIENT_ID` | `openbelfry-hub-wiki` | OAuth client id (defaults in code if unset). |
| `BELFRY_API_URL` | — | Optional override for the Belfry API base. |
| `SESSION_SECRET` | dev secret in compose | HMAC key for signed session cookies (`openssl rand -hex 32` in prod). |
| `DATA_DIR` | `/data` | SQLite DB and uploads directory. |
| `QDRANT_URL` | `http://qdrant:6333` | Qdrant HTTP endpoint. |
| `GEMINI_API_KEY` | empty | Enables Gemini embeddings; empty uses local deterministic embeddings. |

## API routes

| Route | Methods | Notes |
| --- | --- | --- |
| `/api/health` | GET | SQLite + Qdrant status; lazily syncs wiki pages into Qdrant. |
| `/api/auth/login`, `/callback`, `/logout`, `/session`, `/demo` | GET/POST | Belfry OAuth PKCE + session + demo roles. |
| `/api/rooms`, `/api/rooms/[id]` | GET, POST, PATCH | Host/admin manage spaces (name, floor, zone type, description). |
| `/api/wiki`, `/api/wiki/[slug]`, `/api/wiki/[slug]/revisions` | GET, POST, PATCH | Member+ author/update pages with revisions + Qdrant upsert. |
| `/api/search` | GET | `?q=&category=&room_id=` Qdrant semantic search with SQLite fallback. |
| `/api/uploads`, `/api/uploads/[filename]` | POST, GET/HEAD | Member+ media uploads; range-capable streaming. |
| `/api/belfry/export`, `/api/belfry/me` | GET | Belfry member data export / profile proxy. |

## Project structure

```
src/app/            Next.js App Router pages and API routes
src/components/     WikiShell, TopBar, SidebarNav, SearchModal, Markdown, page clients
src/components/ui/  shadcn/ui primitives (button, dialog, tabs, select, sheet, …)
src/lib/            SQLite (db.ts), Qdrant (qdrant.ts), auth, RBAC, config, helpers
tests/              Vitest suites for auth, session, export, API routes
Dockerfile          Multi-stage node:22-bookworm-slim image
docker-compose.yml  hub-wiki (:8182) + qdrant (v1.13.4)
```
