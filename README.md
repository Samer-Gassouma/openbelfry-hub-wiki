# Valley of the Commons Wiki

The shared community wiki for **Valley of the Commons** at Commons Hub, Austria (4 July – 5 September 2027) — a warm editorial wiki for people thinking of coming and people already here. Built with Next.js, shadcn/ui, SQLite, and Qdrant.

## Features

- **Exact Valley of the Commons design system** — Warm Editorial Commons palette in light mode (`#fff8df` parchment reading surface, `#fffaf0` ivory paper cards, `#fff0cd` sunlit sand sidebar, `#233b30` pine ink, `#214e3f` forest-emerald primary) and Deep Forest Commons Night dark mode (`#0f1d18` background, `#152821` cards/sidebar, `#fff8df` cream text, `#60987e` valley-sage primary, warm coral `#f7a297` and gold `#f6be57` highlights). Georgia serif headings, Avenir Next / system body, 14px radii.
- **Zero-flash Light / Dark / System theme** — inline pre-paint script applies the stored theme; animated toggle lives in the top bar.
- **Unified Post / Sub-post model** — no separate feed silo. Every top-level Post lives in the category tree; Sub-posts (threads) attach beneath posts and are counted in the sidebar, directory, and article view. `/feed` redirects to `/`.
- **Editorial Home** — serif “Valley of the Commons Wiki” heading, calm intro, two quick-start cards (“Thinking of coming?” and “Already at Commons Hub?”), full Posts Directory grouped by category, and a Recently updated Posts & Sub-posts table.
- **2-column post composer** — `/create?parent=<slug>&mode=type|voice|video` with a 3-pill Type / Voice / Video switcher, voice capture (MediaRecorder timer + pulsing waveform) and walk-and-talk video (live camera preview + AI highlights with inline Edit / Remove Highlights), always-available Markdown draft editor, and a sticky right rail with live Qdrant related posts (“Make sub-post” / “Link related”) and Placement & Access controls.
- **Connected reading experience** — sub-post back-card, animated Read / Sub-posts (N) / Edit / History tabs, embedded video/voice players, warm `.wiki-prose` typography, rules callout, always-visible Sub-posts list with Type / Voice / Video quick-add buttons, and a right-rail Related Posts card (linked + backlinked).
- **Command search** — `⌘K` / `Ctrl+K` opens a dialog with debounced semantic search via `GET /api/search?q=` (Qdrant with deterministic local embeddings, falling back to SQLite search).
- **Spaces directory** — clean table of rooms and outdoor zones; hosts/admins can add or edit spaces.
- **Sign in with Belfry + RBAC** — OAuth 2.0 PKCE against Belfry, with optional local demo sessions (`viewer` / `member` / `host` / `admin`). Members+ create posts; hosts/admins manage spaces.
- **SQLite + Qdrant** — rooms, posts, sub-posts, revisions, and uploads in `DATA_DIR`; semantic related-post matching in Qdrant.
- **No external font fetches** — local Georgia / Avenir Next / system stacks so Docker builds work offline.

## Quickstart with Docker Compose

**Prerequisites:** Docker Engine with the Compose plugin.

```bash
cp .env.example .env
# Set SESSION_SECRET in .env — required by Compose:
#   openssl rand -hex 32
docker compose up --build -d
```

- App: **http://127.0.0.1:8182** (bound to localhost only)
- API health (SQLite + Qdrant): **http://127.0.0.1:8182/api/health**
- Containers: `openbelfry-hub-wiki` and `openbelfry-hub-wiki-qdrant`
- Data persists in the named volumes `wiki_data` (`/data`) and `qdrant_data`.

`NEXT_PUBLIC_BELFRY_DEMO_MODE` defaults to `false`. To explore the app without a Belfry account, set it to `true` in `.env` and rebuild — the **Sign in with Belfry** menu then offers compact **Local demo** options (`Member` / `Host` / `Admin`). Use `docker compose logs -f hub-wiki` to follow startup and `docker compose down` to stop.

### Sign in with a local Belfry

By default the stack authenticates against `https://belfry.valleyofthecommons.com`. To use a Belfry running locally (e.g. OpenBelfry on port 8180), set in `.env`:

```bash
BELFRY_ORIGIN=http://127.0.0.1:8180
```

`NEXT_PUBLIC_APP_URL` is baked into the image at build time and must match the redirect URI registered with Belfry (`<origin>/api/auth/callback`). If you change it or other `NEXT_PUBLIC_*` values in `.env`, rebuild with `docker compose up --build -d`.

## Production deployment

1. **Configure environment** — copy the example and fill in the required values:

   ```bash
   cp .env.example .env
   openssl rand -hex 32    # paste into SESSION_SECRET
   ```

   In `.env`, set:
   - `SESSION_SECRET` — required; a random 32-byte hex secret (`openssl rand -hex 32`).
   - `NEXT_PUBLIC_APP_URL` — your production HTTPS origin (e.g. `https://wiki.valleyofthecommons.com`). It must match the Belfry OAuth `redirect_uri` (`<origin>/api/auth/callback`).
   - `NEXT_PUBLIC_BELFRY_DEMO_MODE=false` — disable demo sessions.
   - `BELFRY_CLIENT_ID` — OAuth client id registered with Belfry.
   - Optional: `GEMINI_API_KEY`, `GROQ_API_KEY` to enable Gemini embeddings/media analysis and Groq Whisper STT.

2. **Build and start**:

   ```bash
   docker compose up --build -d
   ```

   The app binds to `127.0.0.1:8182:3000` only — it is not exposed publicly by the container.

3. **Reverse proxy** — place **nginx + Cloudflare Tunnel** in front of `127.0.0.1:8182` for TLS and public access, forwarding to `http://127.0.0.1:8182`.

4. **Backups** — schedule a daily cron job that copies the SQLite database out of the `wiki_data` volume (mounted at `/data` in the `hub-wiki` container):

   ```cron
   15 3 * * * docker exec openbelfry-hub-wiki sqlite3 /data/wiki.db ".backup '/data/backup-wiki.db'" && docker cp openbelfry-hub-wiki:/data/backup-wiki.db /srv/backups/wiki-$(date +\%F).db
   ```

   Adjust the database filename (if different) and backup destination to your host layout; prune old backups as needed.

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
npm test          # vitest run (88 tests)
npm run lint
npm run build && npm start
```

## Environment variables

| Variable | Compose value | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_BELFRY_DOMAIN` | `valleyofthecommons.com` | Community domain for `/.well-known/belfry.json` discovery. |
| `NEXT_PUBLIC_APP_URL` | `http://127.0.0.1:8182` | Public app origin; baked at build time. Must match Belfry `redirect_uri`. |
| `BELFRY_ORIGIN` | `https://belfry.valleyofthecommons.com` | Explicit Belfry origin; use `http://127.0.0.1:8180` for local OpenBelfry. |
| `BELFRY_ISSUER_URL` | empty | Optional OIDC issuer URL override for Belfry discovery. |
| `NEXT_PUBLIC_BELFRY_DEMO_MODE` | `false` | Enables compact Local demo sign-in options when `true`; baked at build time. |
| `BELFRY_CLIENT_ID` | `openbelfry-hub-wiki` | OAuth client id (defaults in code if unset). |
| `BELFRY_API_URL` | — | Optional override for the Belfry API base. |
| `SESSION_SECRET` | required (no default) | HMAC key for signed session cookies (`openssl rand -hex 32`). |
| `DATA_DIR` | `/data` | SQLite DB and uploads directory. |
| `QDRANT_URL` | `http://qdrant:6333` | Qdrant HTTP endpoint. |
| `GEMINI_API_KEY` | empty | Enables Gemini embeddings and media analysis; empty uses local fallbacks. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model used for media analysis. |

## API routes

| Route | Methods | Notes |
| --- | --- | --- |
| `/api/health` | GET | SQLite + Qdrant status; lazily syncs posts into Qdrant. |
| `/api/auth/login`, `/callback`, `/logout`, `/session`, `/demo` | GET/POST | Belfry OAuth PKCE + session + demo roles. |
| `/api/rooms`, `/api/rooms/[id]` | GET, POST, PATCH | Host/admin manage spaces (name, floor, zone type, description). |
| `/api/wiki`, `/api/wiki/[slug]`, `/api/wiki/[slug]/revisions` | GET, POST, PATCH | Member+ author/update posts & sub-posts with revisions + Qdrant upsert. |
| `/api/wiki/related` | POST | Live related top-level posts with `thread` / `link` / `new` suggestion. |
| `/api/media/analyze` | POST | Member+ multipart voice/video analysis into a structured draft + highlights. |
| `/api/search` | GET | `?q=&category=&room_id=` Qdrant semantic search with SQLite fallback. |
| `/api/admin/reindex` | POST | Admin; re-embeds and re-upserts every post into Qdrant. |
| `/api/uploads`, `/api/uploads/[filename]` | POST, GET/HEAD | Member+ media uploads; range-capable streaming. |
| `/api/belfry/export`, `/api/belfry/me` | GET | Belfry member data export / profile proxy. |

## Project structure

```
src/app/            Next.js App Router pages and API routes
src/components/     WikiShell, TopBar, SidebarNav, MainPageClient, WikiEditorClient,
                    WikiArticleClient, VideoHighlightPlayer, SearchModal, Markdown, …
src/components/ui/  shadcn/ui primitives (button, dialog, tabs, select, sheet, …)
src/lib/            SQLite (db.ts), Qdrant (qdrant.ts), auth, RBAC, related, helpers
tests/              Vitest suites for auth, session, export, API routes, backend Pass 1
Dockerfile          Multi-stage node:22-bookworm-slim image
docker-compose.yml  hub-wiki (:8182) + qdrant (v1.13.4)
```
