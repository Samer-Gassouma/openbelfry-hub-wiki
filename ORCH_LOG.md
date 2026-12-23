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

## Milestone 2 — Frontend UI

Status: **complete** (`npm run typecheck` and `npm run build` exit 0; 84/84 tests passing; production smoke test returns HTTP 200 for `/`, `/wiki/[slug]`, `/create`, `/rooms`, and `/wiki/[slug]/edit`).

### Shared UI & Auth

- `src/components/HubNav.tsx` — sticky brand mark + “OpenBelfry Hub Wiki” linking to `/`; nav links Explore Hub (`/`), Create / Video Wiki (`/create`), Rooms & 3D Scan (`/rooms`) with active states. Reads `GET /api/auth/session`, shows user identity (`profile` name, email/nip05/npub) and role badge with demo tag; when signed out shows “Sign in with Belfry” (`/api/auth/login`) plus compact Member/Host/Admin demo role buttons when `demoEnabled`; when signed in shows Sign Out (`POST /api/auth/logout`).
- `src/components/useHubSession.ts` — shared client session hook with cross-component `hub-session-change` event refresh.
- `src/components/DemoRoleButtons.tsx` — compact `POST /api/auth/demo` role buttons with pending/error states, reused by nav and access gates.
- `src/components/HubFooter.tsx`, `src/app/layout.tsx` — updated metadata for OpenBelfry Hub Wiki and rendered `HubNav` in the root layout.
- `src/lib/hub-constants.ts` — client-safe category/role metadata, format helpers, and typed API response shapes matching Milestone 1 routes.
- `src/components/Markdown.tsx` — safe dependency-free markdown renderer (headings, paragraphs, bold, inline code, bullet/numbered lists, blockquotes, code fences, links; URL scheme validation; React-escaped output).

### Interactive 3D Hub Map

- `src/components/HubMap3D.tsx` — client component built on vanilla `three`, `OrbitControls`, and `GLTFLoader` with ResizeObserver sizing and full WebGL/geometry/material/texture disposal on unmount.
- Renders seeded rooms as colored translucent volumes with floor slabs, edges, a ground grid, an outdoor courtyard zone, and floating canvas-texture room name sprites.
- Clickable wiki pins at `(pin_x, pin_y, pin_z)` (room-center fallback) with category colors, glow sprites, hover-independent raycaster clicks (ignoring orbit drags and hidden filters), distinct selected/highlighted styling, and camera + OrbitControls target fly-to easing.
- Floating preview card with category, required role, summary, location, rules/highlight counts, close button, and “Open Guide” link to `/wiki/[slug]`.
- Floor filters (All / Floor 0 / Floor 1 / Outdoor), plus an optional `.glb` slot: detects room `scan_glb_url`, accepts local `.glb` picks, loads models into the same scene (auto-scaled/centered), and toggles between Floorplan and 3D Scan with loading/error states.

### Video Highlight Player

- `src/components/VideoHighlightPlayer.tsx` — wraps `<video controls playsInline>` in a relative stage; syncs `currentTime` on `timeupdate`/`seeked`; renders an SVG overlay (`viewBox="0 0 1000 1000" preserveAspectRatio="none"`) with `box_2d` `[ymin, xmin, ymax, xmax]` bounding boxes, corner accents, and crisp counter-scaled callout labels while inside `[start_sec, end_sec]`; renders clickable timeline chips with timestamp range, label, note, and `thumbnail_url` JPEG that seek to `start_sec` and play. Includes a video-less stage fallback so seeded pages with highlights still preview boxes.

### Pages & Flows

- Home / Hub Explorer (`src/app/page.tsx` + `src/components/HubExplorerClient.tsx`): hero with live counts, debounced `GET /api/search?q=&category=&room_id=` semantic search with Qdrant / SQLite fallback source badge and match scores, clickable results that fly the 3D camera and highlight pins, embedded `<HubMap3D>`, category filter pills (All, space, equipment, activity-inside, activity-outside, rule, guide), room filter, and directory cards (title, summary, category, room/outdoor badge, required role, rules count, update date, score, Open Guide / Show on map). Supports `/?pin=<slug>` deep links.
- Wiki detail (`src/app/wiki/[slug]/page.tsx` + `src/components/WikiDetailClient.tsx`): safe markdown body, interactive rules checklist, required-role badge + description, steward contact callout (`mailto:`), indoor room details/pin coordinates or outdoor GPS/altitude/heading, member+ Edit link (`/wiki/[slug]/edit`), collapsible revision history (`GET /api/wiki/[slug]/revisions`), `<VideoHighlightPlayer>` when video media or highlights exist, and an uploaded-photo gallery.
- Create & Edit (`src/app/create/page.tsx`, `src/app/wiki/[slug]/edit/page.tsx`, `src/components/WikiEditorClient.tsx`): member+ role gate with sign-in/demo access card; on `/create` two tabs — Standard Editor (title, summary, category, markdown, dynamic rules list, required role, steward contact, indoor room picker auto-populating pin coordinates or outdoor lat/lng/altitude/heading, photo/video upload via `POST /api/uploads`, POST/PATCH to `/api/wiki`) and Walk-and-Talk tab.
- `src/components/WalkAndTalkStudio.tsx`: upload or in-browser `MediaRecorder` recording (live preview, REC timer), automatic `navigator.geolocation` (lat/lng/altitude) and `DeviceOrientationEvent` heading capture with live sensor status badges and iOS compass permission button, `POST /api/video/analyze` with `sensors` JSON, AI/fallback status banner, then a Review & Publish screen with `<VideoHighlightPlayer>`, editable draft fields/rules/highlights, room + pin confirmation (auto-filled from room), and “Approve & Publish” (`POST /api/wiki` including video media).
- Host Room Manager (`src/app/rooms/page.tsx` + `src/components/RoomsManagerClient.tsx`): lists rooms with floor, zone type, coordinates, dimensions, color, and `.glb` scan status; host/admin add room (`POST /api/rooms`), inline edit (`PATCH /api/rooms/[id]`), upload/replace `.glb` scan (`POST /api/uploads` → `PATCH /api/rooms/[id]` with `scanGlbUrl`), or remove scan; live `/api/health` indicator showing Qdrant `hub_anchors` collection readiness for future 3D scan keyframes.

### Styling

- `src/app/globals.css` rewritten as a dark-first, responsive hub design system (sticky nav/auth bar, search, 3D map overlays/preview card, directory cards, wiki prose, video player overlay/chips, editor tabs/forms/media, Walk-and-Talk capture/review, room manager, plus minimal dashboard compatibility). Mobile breakpoints at 980/760/540px and reduced-motion support.

### Backend compatibility fix

- `src/app/api/auth/demo/route.ts`: added exported `POST` overloads so the handler remains callable without a `Request` in tests while satisfying Next.js generated route type validation (`FirstArg` must not include `undefined`).

### Verification

- `npm run typecheck` → `tsc --noEmit` exits 0.
- `npm run build` → Next.js 15.5.31 production build exits 0.
- `npx vitest run` → 4 test files, 84 tests passing.

## Milestone 3 — Docker, Docker Compose, Docs

Status: **complete** (Docker build/start/verification handled by orchestrator).

### Dockerfile

- Rewritten as a multi-stage build on `node:22-bookworm-slim`:
  - `deps` — installs `python3 make g++` (for `better-sqlite3` native build), runs `npm ci --no-audit --no-fund`.
  - `prod-deps` — same toolchain, runs `npm ci --omit=dev --no-audit --no-fund`.
  - `builder` — copies `node_modules` from `deps` and project files; accepts `ARG NEXT_PUBLIC_BELFRY_DOMAIN=valleyofthecommons.com`, `ARG NEXT_PUBLIC_APP_URL=http://127.0.0.1:8182`, `ARG NEXT_PUBLIC_BELFRY_DEMO_MODE=true`; runs `npm run build`.
  - `runner` — installs `ffmpeg` and `curl` (`--no-install-recommends`, apt lists cleaned), creates `nodejs` group and `nextjs` user (uid/gid 1001), creates `/data` and `/data/uploads` owned by `nextjs:nodejs`, copies prod `node_modules`, `.next`, `package.json`, `package-lock.json`, `next.config.ts`, `tsconfig.json`; sets `DATA_DIR=/data`, `PORT=3000`, `HOSTNAME=0.0.0.0`; `USER nextjs`, `EXPOSE 3000`, `CMD ["npm", "start"]`.
- `.dockerignore` ignores `node_modules`, `.next`, `.git`, `data`, `.env`, `.env.local`, `*.db`, `*.db-*`, plus coverage/logs/build artifacts and docs.

### Docker Compose (`docker-compose.yml`)

- `qdrant` — `qdrant/qdrant:v1.13.4`, container `openbelfry-hub-wiki-qdrant`, `restart: unless-stopped`, `qdrant_data:/qdrant/storage`, healthcheck using `bash` + `/dev/tcp/127.0.0.1/6333` issuing `GET /readyz` and checking for `200 OK`.
- `hub-wiki` — built from `.`, container `openbelfry-hub-wiki`, `restart: unless-stopped`, port `8182:3000`, `depends_on: qdrant (condition: service_healthy)`, `wiki_data:/data`, env: `DATA_DIR=/data`, `QDRANT_URL=http://qdrant:6333`, `BELFRY_ORIGIN=https://belfry.valleyofthecommons.com`, `NEXT_PUBLIC_BELFRY_DOMAIN=valleyofthecommons.com`, `NEXT_PUBLIC_APP_URL=http://127.0.0.1:8182`, `NEXT_PUBLIC_BELFRY_DEMO_MODE=true`, `SESSION_SECRET=openbelfry-hub-wiki-local-dev-secret-change-in-prod-32bytes`, `GEMINI_API_KEY=`; healthcheck `curl -fsS http://127.0.0.1:3000/api/health || exit 1`.
- Named volumes: `wiki_data`, `qdrant_data`.

### Docs

- `.env.example` updated with Docker Compose vs local dev notes, `BELFRY_ORIGIN` local override (`http://127.0.0.1:8180`), `GEMINI_API_KEY` behavior, `DATA_DIR`, `QDRANT_URL`.
- `README.md` rewritten concisely: feature overview, Docker Compose quickstart (`docker compose up --build -d`, app on `:8182`, `/api/health`), switching `BELFRY_ORIGIN` to local Belfry, enabling `GEMINI_API_KEY` for live Walk-and-Talk analysis and Gemini embeddings, optional `.glb` 3D scan upload, local dev workflow, env table, API routes, project structure.

### Not performed here

- `docker compose` build/start and `git commit` intentionally left to the orchestrator.

## Pass B — Clean editorial shadcn/ui wiki redesign

Status: **complete** (`npm run typecheck`, `npm run build`, and `npm test` all exit 0; 4 test files, 84 tests passing).

### Design direction

- Replaced the dark sci-fi hub UI with a light, editorial wiki: white reading surface, `#f8f9fa` sidebar, `#e5e7eb` hairlines, `#111827` / `#4b5563` ink, and restrained `#2563eb` accent.
- Uses existing shadcn/ui primitives in `src/components/ui/` (`button`, `input`, `textarea`, `badge`, `card`, `dialog`, `dropdown-menu`, `tabs`, `separator`, `select`, `sheet`, `scroll-area`, `avatar`) and `lucide-react` icons.
- System-ui / Inter CSS font stack retained in `src/app/globals.css`; no `next/font/google`, so Docker builds never fetch external fonts.
- Removed the SaaS hero, stat/KPI cards, 3D map, video/Walk-and-Talk studio, 3D coordinates, GPS/camera widgets, and `.glb` scan UI.

### Shared shell & navigation

- `src/components/WikiShell.tsx` — 3-column editorial shell: `TopBar`, 260px sticky left sidebar (`SidebarNav` inside `ScrollArea`), and main reading column.
- `src/components/TopBar.tsx` — 56px sticky white navbar with mobile Sheet sidebar, `BookOpen` + “Hub Wiki” link, centered search trigger with `⌘K` kbd hint, `+ New page` for editors, and a single compact auth DropdownMenu:
  - Signed out: “Sign in with Belfry” (`/api/auth/login`); when `demoEnabled`, a subtle separator and compact Local demo (`Member` / `Host` / `Admin`) items.
  - Signed in: Avatar + name + role badge, role info, Account & passes link, and Sign out (`POST /api/auth/logout`).
- `src/components/SearchModal.tsx` — shadcn Dialog + Input command palette; Cmd/Ctrl+K opens it, 250ms debounce to `GET /api/search?q=`, keyboard Up/Down/Enter + click navigation to `/wiki/[slug]`, result rows with title, one-line summary, category badge, and space name.
- `src/components/SidebarNav.tsx` — server-fed pages/rooms props; Main Page and Spaces links; collapsible category tree grouping every page (Guides, Spaces, Equipment, Activities, House Rules) with blue-50/blue-700 active highlight.

### Pages & components

- Home / Main Page (`src/app/page.tsx` + `src/components/MainPageClient.tsx`): standard wiki main page with “Hack the Hub Wiki” heading, two-sentence welcome note, category-grouped 2-column bordered Directory, and Recently updated table (Page, Space, Access, Updated).
- Wiki Article (`src/app/wiki/[slug]/page.tsx` + `src/components/WikiArticleClient.tsx`): breadcrumb, title, Read | Edit | History shadcn Tabs, Rules callout, attached images/files, sticky right rail with compact Wikipedia-style Infobox (Space, Category, Access, Steward, Last updated) and Contents TOC; Edit tab redirects editors to `/wiki/[slug]/edit` and shows a calm Belfry sign-in notice for viewers; History fetches `GET /api/wiki/[slug]/revisions` with expandable snapshot previews.
- `src/components/Markdown.tsx`: renders `.wiki-prose` HTML with deterministic ids on h2/h3, image syntax support, and exported `extractHeadings(markdown)` returning `{ id, text, level }`.
- Editor (`src/app/create/page.tsx`, `src/app/wiki/[slug]/edit/page.tsx`, `src/components/WikiEditorClient.tsx`): member+ gate with Belfry sign-in card; title/summary, 2×2 metadata grid (Category, Space, Access role, Steward), add/remove rules list, Markdown Write | Preview tabs, `POST /api/uploads` attach button that appends Markdown image/link, Save/Publish and Cancel.
- Spaces (`src/app/rooms/page.tsx` + `src/components/RoomsManagerClient.tsx`): clean space table (Name, Floor, Indoor/Outdoor badge, Description, linked wiki page count); host/admin `+ Add space` Dialog creates via `POST /api/rooms` or edits via `PATCH /api/rooms/[id]` (name, floor, type, description only).
- Account (`src/app/dashboard/page.tsx` + `src/components/DashboardClient.tsx`): rebuilt cleanly inside `WikiShell` with identity details, signer reveal/copy, passes table, and export builder.
- `src/app/layout.tsx`: removed `HubNav`, updated metadata/theme-color for the clean wiki, and replaced skip-link styling with Tailwind utilities.
- Deleted obsolete components: `HubNav.tsx`, `HubFooter.tsx`, `HubExplorerClient.tsx`, `WikiDetailClient.tsx`, `BrandMark.tsx`, `DemoSignInButton.tsx` (earlier removed: `DemoRoleButtons.tsx`, `HubMap3D.tsx`, `VideoHighlightPlayer.tsx`, `WalkAndTalkStudio.tsx`, and `/api/video/analyze`).

### Docs

- `README.md` rewritten for the clean shadcn/ui editorial wiki redesign (features, quickstart, env, API routes, project structure).

### Verification

- `npm run typecheck` → `tsc --noEmit` exits 0.
- `npm run build` → Next.js 15.5.31 production build exits 0.
- `npm test` → 4 test files, 84 tests passing.

## Pass C — Zero-flash dark mode & motion polish

Status: **complete** (`npm run typecheck`, `npm test`, and `npm run build` all exit 0).

### Dark mode (Light / Dark / System)

- Added `framer-motion`.
- `src/app/globals.css`: added `@custom-variant dark (&:is(.dark *));`; defined refined `.dark` shadcn variables (`--background: #09090b`, `--sidebar`/`--card: #111113`, `--popover`/`--muted: #18181b`, `--border`/`--input: #27272a`, `--foreground: #fafafa`, `--muted-foreground: #a1a1aa`, `--accent`/`--ring`: `#60a5fa` dark / `#2563eb` light) and prose tokens (`--brand-hover`, `--selection`, `--code-bg`/`--code-border`/`--code-foreground`, `--table-stripe`) so `.wiki-prose` headings, links, code blocks, tables, blockquotes, callouts, and rules stay sharp in both themes. Added smooth color transitions and dialog/popover entrance animations.
- `src/app/layout.tsx`: `suppressHydrationWarning` on `<html>`; inline `<head>` script applies stored `hub-wiki-theme` (`light` | `dark` | `system`, default `system`) before paint; wrapped children in `ThemeProvider` (with Framer Motion `MotionConfig reducedMotion="user"`) and `ToastProvider`.
- `src/components/ThemeProvider.tsx`: exports `ThemeProvider` and `useTheme()` (`theme`, `resolvedTheme`, `setTheme`); persists `hub-wiki-theme`, toggles `.dark`, and listens to `prefers-color-scheme` while set to System.
- `src/components/TopBar.tsx`: added Sun/Moon/Monitor theme DropdownMenu beside the auth menu with animated icon crossfade/rotate.
- Audited and replaced hardcoded light-only surfaces/text in `WikiShell`, `TopBar`, `SidebarNav`, `SearchModal`, `MainPageClient`, `WikiArticleClient`, `Markdown`, `WikiEditorClient`, `RoomsManagerClient`, `DashboardClient`, and `ui/*` with semantic tokens plus dark status-tone variants.

### Animations & micro-interactions

- `PageTransition.tsx` (used by `WikiShell.tsx`): fade + 6px rise keyed by pathname (180ms easeOut).
- `SidebarNav.tsx`: animated height/opacity category expand/collapse, rotating chevrons, and shared `layoutId="sidebar-active-pill"` active indicator.
- `WikiArticleClient.tsx`: 2px reading progress bar below the 56px TopBar using `useScroll` + `useSpring`; IntersectionObserver scroll-spy TOC with `layoutId="toc-active-indicator"`; animated Read | Edit | History tab pill (`layoutId="article-tab-pill"`).
- `SearchModal.tsx`: scale/fade results entrance with subtle per-row stagger.
- `Toast.tsx`: `ToastProvider` + `useToast` with animated bottom-right toasts auto-dismissing after 2.6s; wired into `WikiEditorClient` (upload, save/publish) and `RoomsManagerClient` (space save).
- `Markdown.tsx`: hover-visible `#` heading anchor buttons that copy section URLs, animate to a Check icon, and toast “Link copied”.
- Subtle hover background transitions on directory cards and table rows.

### Verification

- `npm run typecheck` → `tsc --noEmit` exits 0.
- `npm test` → 4 test files, 84 tests passing.
- `npm run build` → Next.js 15.5.31 production build exits 0.

## Pass 2 — Frontend UI for Wiki / Blog / Thread + Voice & Video AI

Status: **complete** (`npm run typecheck`, `npm test`, and `npm run build` all exit 0; 5 test files, 88 tests passing).

### Media players

- `src/components/VideoHighlightPlayer.tsx` — shadcn Card + HTML5 `<video controls playsInline>` in a `relative aspect-video` wrapper; `timeupdate`/`seeked` tracking; pointer-events-none SVG overlay (`viewBox="0 0 1000 1000" preserveAspectRatio="none"`) drawing active `box_2d` outlines with non-scaling strokes; floating label/note pill per active highlight; "Highlights (N)" bar with Show/Hide boxes toggle; clickable timestamp chips (`0:08 · Label`) that seek and play. Also exports compact `VoiceNotePlayer` Card (Mic icon, "Voice recording" label, native `<audio controls className="w-full">`).

### Composer (create/edit)

- `src/app/create/page.tsx` reads `?type=` and `?parent=` server-side and passes initial entry type/parent to `WikiEditorClient`; `src/app/wiki/[slug]/edit/page.tsx` passes canonical wiki pages.
- `src/components/WikiEditorClient.tsx`:
  - Member+ Belfry gate preserved; Entry Type segmented selector (Wiki Page | Blog Post | Thread) with Parent Wiki Page Select when Thread is chosen.
  - Create mode 3 input-method tabs: **Write** (Markdown Write | Preview, rules list, Attach photo/file), **Voice / Mic** (MediaRecorder mic capture with live timer/pulsing dot/Stop/Retake, or audio upload `.webm/.mp3/.m4a/.wav/.ogg`, "Analyze Voice with AI"), **Video Walk-and-Talk** (camera+mic MediaRecorder with live muted video preview, timer, Stop/Retake, or video upload `.mp4/.webm/.mov`, "Analyze Video with AI").
  - Both analysis buttons POST FormData (`file`, `mode`, `entryType`, `parentSlug`) to `/api/media/analyze`, populate title/summary/body/category/room/requiredRole/rules, set `audioUrl` or `videoUrl` + `videoHighlights`, show an honest Gemini/fallback status banner and player preview, and populate the related panel.
  - Smart Related Existing Wiki Pages panel: auto-populated by analysis, manual "Check related pages" button, 700ms debounced check via `POST /api/wiki/related`, similarity % badges, 1-click "Post as Thread on this page" and "Link as Related", removable linked-slug badges.
  - Persists `entryType`, `parentSlug`, `relatedSlugs`, `videoUrl`, `audioUrl`, `videoHighlights` on POST/PATCH with toast confirmation; edit mode shows existing media previews.
- `src/lib/hub-constants.ts`: added client-safe response types (`RelatedMatchSummary`, `RelatedResponse`, `RelatedPageMeta`, `MediaAnalyzeDraft`, `MediaAnalyzeResponse`).

### Article view

- `src/app/wiki/[slug]/page.tsx`: passes `threads` (`listThreadsByParentSlug`), `relatedPages` (linked + backlinked), and `parentPage` to the article client.
- `src/components/WikiArticleClient.tsx`: thread parent banner linking to `/wiki/[parentSlug]`; tabs Read | Threads (N) | Edit | History with `layoutId="article-tab-pill"`; Read tab renders `VideoHighlightPlayer` / `VoiceNotePlayer` above prose, plus a compact "Related threads & links" footer; Threads tab has "+ Add thread (Video / Voice / Text)" to `/create?parent=<slug>&type=thread` and lists threads with Video/Voice badges, author, date, or a calm empty state.

### Feed & navigation

- `src/app/feed/page.tsx` + `src/components/FeedClient.tsx`: editorial list of blogs & threads with All | Blogs | Threads filters, entry-type and Video/Voice badges, summaries, parent wiki links, author/date, and "+ New post" (`/create?type=blog`).
- `src/components/SidebarNav.tsx`: category tree limited to canonical `entryType === 'wiki'` pages; added "Blogs & Threads" (`/feed`, `MessageSquareText` icon) under Main Page and Spaces.
- `src/components/MainPageClient.tsx`: Directory and Recently updated limited to canonical wiki pages; added compact "Recent Blogs & Threads" section with "View all" link when present.

### Verification

- `npm run typecheck` → `tsc --noEmit` exits 0.
- `npm test` → 5 test files, 88 tests passing.
- `npm run build` → Next.js 15.5.31 production build exits 0 (includes `/feed`).

## Pass 2 — Valley of the Commons Theme, Unified Navigation & 2-Column Composer

Status: **complete** (`npm run typecheck`, `npm test`, and `npm run build` all exit 0; 5 test files, 88 tests passing).

### Valley of the Commons theme

- `src/app/globals.css` updated to the exact Warm Editorial Commons palette in light mode (`--background: #fff8df`, `--card`/`--popover: #fffaf0`, `--sidebar: #fff0cd`, `--muted`/`--secondary: #f9e3cb`, `--border`/`--input: rgba(26, 52, 43, 0.16)`, `--foreground: #233b30`, `--heading: #162e26`, `--muted-foreground: #435448`, `--primary`/`--accent: #214e3f`, plus `--sage: #60987e`, `--terracotta: #902f29`, `--coral: #f7a297`, `--coral-hover: #fcbbb0`, `--coral-ink: #39221f`, `--glow: #f6be57`, `--radius: 0.875rem`) and Deep Forest Commons Night in `.dark` (`--background: #0f1d18`, `--card`/`--sidebar: #152821`, `--popover`/`--muted`/`--secondary: #1d352c`, `--border`/`--input: rgba(255, 248, 223, 0.14)`, `--foreground: #fff8df`, `--heading: #fffaf0`, `--muted-foreground: #b5c7bc`, `--primary`/`--accent: #60987e`, coral/gold highlights). Headings use Georgia, "Times New Roman", serif with `-0.015em` letter-spacing and `var(--heading)`; body uses "Avenir Next", Avenir, system-ui at 16px / 1.7 line-height. Added waveform pulse keyframes and `.editor-title-input` serif field styling.
- `src/app/layout.tsx`: metadata title/description/applicationName branded "Valley of the Commons Wiki"; light/dark `themeColor`; zero-flash inline theme script preserved.
- `src/components/TopBar.tsx`: "Valley of the Commons Wiki" serif brand, "New post" button, "Search posts" trigger; Light / Dark / System theme menu preserved.
- `src/components/WikiShell.tsx`: sidebar uses `bg-sidebar`; added subtle footer attribution "Valley of the Commons · Commons Hub, Austria · Powered by OpenBelfry".
- Copy updated across Main Page, Search modal, Spaces manager, media analyze prompt, and `package.json` description.

### Unified navigation & Home

- `src/app/feed/page.tsx` now calls `redirect("/")`; deleted unused `src/components/FeedClient.tsx`.
- `src/components/SidebarNav.tsx`: top links "Home" (`/`) and "Spaces" (`/rooms`); collapsible "Posts" tree grouped by Category (Guides, Spaces, Equipment, Activities, House Rules) listing all top-level Posts (`entryType !== "thread"`) with a subtle sub-post count pill (thread icon + count) when sub-posts exist.
- `src/components/MainPageClient.tsx`: serif "Valley of the Commons Wiki" heading with calm two-sentence intro for Commons Hub, Austria (4 July – 5 September 2027); quick-start cards "Thinking of coming?" (Welcome, Visiting & Preparing, Belfry Accounts & House Culture) and "Already at Commons Hub?" (Community Kitchen & Coffee Bar, Quiet Coworking & Call Booths, Hardware Workshop, Main Hall, Alpine Trails & Courtyard); full Posts Directory grouped by category with sub-post and related-link count badges; Recently updated Posts & Sub-posts table.

### 2-column post composer

- `src/app/create/page.tsx` supports `?parent=<slug>&mode=type|voice|video`; `src/app/wiki/[slug]/edit/page.tsx` uses the shared composer.
- `src/components/WikiEditorClient.tsx` rebuilt as a spacious `lg:grid-cols-[minmax(0,1fr)_340px]` layout:
  - Left: sub-post context banner ("Adding sub-post under [Parent]" + "Detach as standalone post"), 3-pill Type | Voice | Video switcher with animated pill, Voice capture (mic MediaRecorder live timer + pulsing waveform bars, upload, "Generate Post with AI"), Video walk-and-talk (live camera preview, upload, "Analyze Video & Highlight with AI", `VideoHighlightPlayer`, inline "Edit / Remove Highlights" list with editable label/note/timing and delete), and always-available draft editor (serif Title, Summary, Markdown Write | Preview with Attach photo/file, compact Rules).
  - Right sticky rail: "Connect to the Wiki" (live Qdrant related posts updating after AI analysis and debounced on Title/Summary/Body plus manual Refresh; match cards with Title, Category, Match %, snippet, "Make sub-post" and "Link related" buttons; removable linked-related pills) and "Placement & Access" (Space, Category, Access Role, Steward, "Publish Post" / "Publish Sub-post" / "Save changes" + Cancel).

### Connected reading experience

- `src/components/WikiArticleClient.tsx`: parent breadcrumb + "Sub-post of [Parent]" back-card; animated Read | Sub-posts (N) | Edit | History tabs; Read tab embeds video/voice players above `.wiki-prose`, rules callout, attachments, and an always-visible "Sub-posts (N)" section (cards with title, summary, Video/Voice badges, author, date) with "+ Add sub-post" Type / Voice / Video quick links to `/create?parent=<slug>&mode=...`; right rail keeps Quick facts and Contents TOC and adds a Related Posts card for linked & backlinked posts.

### Docs & verification

- `README.md` and `ORCH_LOG.md` updated for Valley of the Commons Wiki branding, unified Post/Sub-post model, theme, and 2-column composer.
- `npm run typecheck` → `tsc --noEmit` exits 0.
- `npm test` → 5 test files, 88 tests passing.
- `npm run build` → Next.js 15.5.31 production build exits 0.

## Pass 3 — Gemini model config, embeddingModel payloads & reindexing

Status: **complete** (`npm run typecheck`, `npm test` 88/88, and `npm run build` all pass).

- `docker-compose.yml`: `GEMINI_API_KEY: ${GEMINI_API_KEY:-}` and added `GEMINI_MODEL: ${GEMINI_MODEL:-gemini-3.5-flash-lite}` (Compose interpolates from `.env`).
- `src/app/api/media/analyze/route.ts`: `GEMINI_MODEL` reads `process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite"` (`gemini-2.5-flash` is unavailable to new keys). Documented `GEMINI_MODEL` in `.env.example` and `README.md`.
- `src/lib/qdrant.ts`: every Qdrant point payload now stores `embeddingModel` (the model actually used for that vector); added `reindexAllPagesInQdrant()` and `listStoredEmbeddingModels()`; `syncAllPagesToQdrant()` delegates to the reindex helper.
- `src/app/api/health/route.ts`: once per process, compares stored payload `embeddingModel` values with `getEmbeddingModel()` and re-upserts all pages when they drift.
- Added `POST /api/admin/reindex` (admin role required) returning `{ reindexed, embeddingModel }`.

## Pass 4 — UI & CSS Polish Overhaul

Status: **complete** (`npm run typecheck`, `npm test` 88/88, and `npm run build` all exit 0).

- `src/app/globals.css`: added global `a { text-decoration: none; }` in `@layer base`; inline links are now underlined only inside `.wiki-prose` (3px offset, primary-tinted decoration that solidifies on hover). Upgraded `.dark` tokens to the sharp layered High-Contrast Forest palette (`#0d1915` canvas, `#13231d` cards, `#1a2f27` muted/popover, `#60987e` sage primary, `#ece6d2`/`#fff8df` text, translucent warm borders, `#101e19` sidebar) and aligned the light sidebar to `#f8edd4`.
- `src/app/layout.tsx` + `src/components/ThemeProvider.tsx`: unset theme now defaults to warm parchment light mode (pre-paint script and provider state), while Light / Dark / System switching still persists via `hub-wiki-theme`.
- `src/components/WikiShell.tsx` + `src/components/SidebarNav.tsx`: desktop sidebar is `w-[264px] shrink-0 overflow-x-hidden`; replaced Radix `ScrollArea` (display:table wrapper caused truncation/clipping) with a native `h-full w-full overflow-y-auto overflow-x-hidden` container. Every sidebar row uses `flex w-full min-w-0 items-center justify-between gap-2`, truncating title flex-1 span, and shrink-0 sub-post count pills.
- `src/components/TopBar.tsx`: brand now uses `/valley-logo.png` (28px) with Georgia-serif "Valley of the Commons" + subtle "Wiki" pill; crisper search trigger, solid emerald "+ New post" button, refreshed theme toggle, and matching mobile sheet header.
- `src/components/MainPageClient.tsx`: editorial gradient Hero Card with 44px logo emblem, event pill, serif title, two-sentence intro, and "+ New post" / "Browse Spaces" actions; two-column Quick-Start cards with polished interactive rows, 1-line subtitles and sub-post count pills; category filter pills (All + categories) above the directory; directory cards show title, 1-line summary, category/space badges, sub-post + related counts, and updated date; removed table link underlines.
- Audited `WikiEditorClient.tsx`, `WikiArticleClient.tsx`, `RoomsManagerClient.tsx`, `DashboardClient.tsx` and `ui/button.tsx`: removed all stray `underline`/`hover:underline` classes outside `.wiki-prose` (breadcrumbs, TOC, sub-post links, related matches, parent banner, website link, button link variant) in favor of color transitions; polished card borders/surfaces while preserving all API contracts and interactive flows.


## Pass 5 — Sticky Sidebar Fix

Status: **complete** (`npm run typecheck`, `npm test` 88/88, `npm run build` pass).

- `src/components/WikiShell.tsx`: `<aside>` is now the sticky element (`sticky top-14 hidden h-[calc(100vh-3.5rem)] w-[264px] shrink-0 self-start overflow-hidden border-r border-sidebar-border bg-sidebar lg:block`); inner wrapper simplified to `h-full min-w-0` (removed nested sticky that was trapped by `overflow-x-hidden`).
- `src/components/TopBar.tsx`: header raised to `sticky top-0 z-40`.
- Verified no overflow-hidden ancestors in WikiShell wrappers, `layout.tsx`, or `globals.css` html/body.

## Pass 6 — Grounded English Text + Voice Chatbot & Animated Guide Avatar

Status: **complete** (`npm run typecheck`, `npm run lint`, `npm test` 113/113 across 6 files, and `npm run build` all exit 0).

### Knowledge, grounding & API

- `src/lib/website-knowledge.ts`: strictly factual knowledge base from https://valleyofthecommons.com/ (`WEBSITE_SOURCE`, `getWebsiteKnowledgeText()`) — Second Edition, Commons Hub, Austria | 4 July – 5 September 2027, David Graeber quote, overview statements, and the nine weekly worlds. No invented addresses, prices, schedules, or facts.
- `src/lib/rbac.ts`: added `canAccessRole(role, requiredRole)` (viewer < member < host < admin) used for role-aware retrieval.
- `src/lib/chat-grounding.ts`: `REFUSAL_MESSAGE`, chat types (`ChatHistoryItem`, `ChatSource`, `GeminiChatPayload`, `ChatResponseBody`), `sanitizeHistory` (last 8 valid turns, trimmed, 800-char cap), strict JSON `buildGroundedSystemPrompt`, `parseAndValidateChatResponse` (code-fence/JSON extraction, cited slug validation against retrieved accessible pages, strict refusal on `grounded: false`/empty answer/no valid sources, deduped wiki + website sources), `findKeywordMatchedPages`, and honest keyword-overlap `buildFallbackChatResponse`.
- `src/app/api/chat/route.ts`: `POST /api/chat` (`force-dynamic`, `nodejs`) supports JSON `{ message, history? }` and multipart `audio` (audio/* or video/webm, ≤15 MB) + `message`/`history`; voice audio is transcribed via Gemini inlineData (`GEMINI_MODEL` or `gemini-3.5-flash-lite`, 30s timeout) with the transcript returned; role-aware accessible page filtering via `canAccessRole`; retrieval combines `findRelatedPages` (Qdrant `wiki_entries` + SQLite keyword fallback) with direct keyword matches, capped at 5 pages; grounded Gemini answering (`responseMimeType: application/json`, temperature 0.1) validated through `parseAndValidateChatResponse`; honest fallback `mode: 'fallback'` when `GEMINI_API_KEY` is missing or Gemini fails; API key never echoed or logged.

### Animated Guide Avatar & chat widget

- `src/components/GuideAvatar.tsx` + `src/app/globals.css`: editorial SVG portrait in the Valley palette (pine, parchment, terracotta/coral, sage, warm skin tones) with `sm`/`md` sizes and `idle` (breathing, head sway, periodic eyelid blink), `listening` (lean-in, pulsing sage rings, waveform pill), `thinking` (head tilt, glancing pupils, golden halo), and `speaking` (coral glow ring, subtle nod, synchronized jaw motion) states plus 5 mouth visemes (`closed`, `slight`, `open`, `round`, `wide`).
- `src/components/WikiChatWidget.tsx`: floating bottom-right "Ask the Wiki" pill with mini avatar; editorial chat panel with avatar header + live status pill, Georgia-serif title, TTS toggle (`aria-pressed`), Reset, Close; starter question chips; Grounded / Not in wiki badges; per-message speaker button; clickable wiki/website source pills (no stray underlines); TTS via `window.speechSynthesis` with English voice preference, `onboundary` word→viseme lip-sync plus rhythmic fallback timer (resets to `closed`/`idle` on end/error); SpeechRecognition (`en-US`, interim results, auto-send) with MediaRecorder multipart fallback and live coral recording indicator; accessible labels and light/dark theme support.
- `src/components/WikiShell.tsx`: mounts `<WikiChatWidget />` across all wiki pages.

### Tests & verification

- `tests/chat-grounding.test.ts`: 25 new tests covering `sanitizeHistory`, `buildGroundedSystemPrompt`, `parseAndValidateChatResponse` (valid wiki/website/both, fences + dedupe, hallucinated/inaccessible slug stripping + refusal, explicit `grounded: false`, empty answer, malformed JSON), `buildFallbackChatResponse` (in-scope wiki/website, out-of-scope refusal, inaccessible page refusal), and `POST /api/chat` (empty message 400, missing message 400, malformed JSON 400, audio without key 503, fallback integration in-scope + out-of-scope).
- `npm run typecheck` → exits 0; `npm run lint` → exits 0; `npm test` → 6 test files, 113 tests passing; `npm run build` → exits 0 (includes `/api/chat`).

## Pass 7 — Local Voice Engine, Realistic 3D Guide Avatar & Full-Screen Call Mode

Status: **complete** (`npm run typecheck`, `npm run lint`, `npm test` 129/129 across 7 files, and `npm run build` all exit 0). Docker image build, live verification, and git commit left to the orchestrator.

### Local voice engine (Docker service)

- `voice-engine/requirements.txt`: `fastapi`, `uvicorn[standard]`, `python-multipart`, `faster-whisper`, `piper-tts`.
- `voice-engine/Dockerfile`: `python:3.11-slim` with `ffmpeg`, `curl`, `ca-certificates`; pre-downloads the Piper `en_US-amy-medium` voice (`.onnx` + `.onnx.json`) and the Faster-Whisper `tiny.en` int8 model at build time into `/models/` for instant offline startup; exposes port 8001 via Uvicorn.
- `voice-engine/app.py`: loads `WhisperModel('tiny.en', device='cpu', compute_type='int8', download_root='/models/whisper')` once at startup; `GET /health` returns `{ ok, stt: 'faster-whisper', stt_model: 'tiny.en', tts: 'piper', voice: 'en_US-amy-medium' }`; `POST /stt` accepts multipart `audio` (≤15 MB), transcodes with ffmpeg to 16 kHz mono PCM WAV, transcribes with `language='en'`, `beam_size=1`, `vad_filter=False`, and cleans temp files; `POST /tts` validates non-empty text (capped at 2000 chars), synthesizes WAV with Piper CLI (`piper --model ... --output_file ...`, falling back to `python -m piper`), verifies non-empty output, and returns `audio/wav`.
- `docker-compose.yml`: added `voice-engine` service (`image: openbelfry-hub-wiki-voice-engine`, `build: ./voice-engine`, `container_name: openbelfry-hub-wiki-voice-engine`, `restart: unless-stopped`, python3 urllib healthcheck on `http://127.0.0.1:8001/health`); `hub-wiki` now receives `VOICE_ENGINE_URL: http://voice-engine:8001`.
- `.env.example`: documented `VOICE_ENGINE_URL`.

### Next.js voice proxy routes & health

- `src/lib/voice-utils.ts`: `MAX_TTS_CHARS = 2000`, `getVoiceEngineUrl()` (defaults to `http://127.0.0.1:8001`, strips trailing slashes), and `stripMarkdownForSpeech()` (removes fenced code blocks, inline code backticks, markdown links/images → labels, headings, bold/italic markers, blockquotes, list bullets, collapses whitespace, trims, caps at 2000 chars).
- `src/app/api/voice/stt/route.ts`: `POST /api/voice/stt` (`force-dynamic`, `nodejs`) validates multipart `audio` (≤15 MB, non-empty), forwards to `${VOICE_ENGINE_URL}/stt` (25s timeout) returning `{ text, provider: 'whisper' }`, and falls back to Gemini inline audio transcription (`GEMINI_MODEL` or `gemini-3.5-flash-lite`) returning `{ text, provider: 'gemini' }`; 503 JSON if neither works.
- `src/app/api/voice/tts/route.ts`: `POST /api/voice/tts` validates JSON `{ text }`, cleans markdown via `stripMarkdownForSpeech`, forwards `{ text: cleaned }` to `${VOICE_ENGINE_URL}/tts` (25s timeout), and returns raw `audio/wav` with `Cache-Control: no-store`; 400 on invalid/empty input, 503 when the engine is unavailable.
- `src/app/api/health/route.ts`: probes `${VOICE_ENGINE_URL}/health` (2500ms timeout, in parallel with Qdrant) and includes `voiceEngine: { ok, url, stt, tts, voice, error? }`.

### Realistic 3D Guide Avatar

- `src/components/GuideAvatar.tsx` + `src/app/globals.css`: replaced the flat SVG portrait with a layered 3D portrait using the four pixel-aligned frames in `public/avatar/` (`guide-idle.jpg`, `guide-blink.jpg`, `guide-talk-mid.jpg`, `guide-talk-open.jpg`), preloaded on mount to avoid flicker. Props: `state`, optional `audioLevel` (real-time RMS 0..1), sizes `xs` (28px floating pill), `sm`, `md` (56px chat header), `lg`, `call` (236px), plus backward-compatible optional `viseme`. Mouth frames are driven by `audioLevel` (`talk-mid` 0.06–0.22, `talk-open` ≥0.22) with a gentle rhythmic fallback cadence when the analyser is silent; blink fades in ~140ms every 3.5–5.5s while not speaking; breathing/sway state animations and concentric reactive sound-wave halos scale dynamically with `audioLevel` while listening/speaking.

### Backend audio playback, mic capture & Full-Screen Call Mode

- `src/components/WikiChatWidget.tsx`: removed `window.speechSynthesis` and `SpeechRecognition`; TTS now fetches `POST /api/voice/tts` → Blob → object URL → `HTMLAudioElement` routed through Web Audio (`AudioContext` + `createMediaElementSource` + `AnalyserNode`) with a `requestAnimationFrame` RMS loop feeding `audioLevel` (throttled) for exact audio-synced lip-sync, autoplay-block notice banner, and object URL revocation on end/unmount. STT records via `MediaRecorder` (`audio/webm;codecs=opus` → `audio/webm` → `audio/mp4`) while a live `MediaStream` `AnalyserNode` drives `audioLevel`; on stop it posts multipart `audio` to `/api/voice/stt`, then submits `{ text }` to `/api/chat`. Added floating "Call" phone button beside "Ask the Wiki" (with `xs` avatar) and a Phone button in the chat header.
- `src/components/CallModeOverlay.tsx` + `.call-mode-backdrop` CSS: full-screen `z-50` call overlay with warm parchment radial glow (light) and deep forest pine radial glow (dark); centered `size='call'` avatar with reactive radial waves and equalizer bars driven by `audioLevel`; top bar with "Valley of the Commons Guide" title, live status pill (`Listening...`, `Thinking...`, `Speaking...`, `Ready — Tap mic to talk`), and `MM:SS` call timer; live caption card with latest user transcript, grounded answer (or welcoming prompt), Grounded / Not in wiki badge, and clickable wiki/website source chips without underlines; bottom controls for Mute/Unmute, large pulsing coral/terracotta Mic start/stop, Switch to Text Chat (closes call, opens chat panel with shared conversation history), and red End Call. In Call Mode replies auto-synthesize through `/api/voice/tts` and speak immediately unless muted. Body scroll lock and Escape-to-end included.

### Tests & verification

- `tests/voice-api.test.ts`: 16 new tests covering `stripMarkdownForSpeech` (links, images, code blocks/backticks, headings, bold/italic, blockquotes/lists, whitespace, truncation), `getVoiceEngineUrl` trailing-slash normalization, and `/api/voice/tts` + `/api/voice/stt` validation (empty/missing text 400, malformed JSON 400, markdown-only 400, cleaned-text forwarding + `audio/wav` response, missing/empty/non-multipart audio 400).
- `npm run typecheck` → exits 0; `npm run lint` → exits 0; `npm test` → 7 test files, 129 tests passing; `npm run build` → exits 0 (includes `/api/voice/stt` and `/api/voice/tts`).

## Pass 8 — Groq Whisper Primary STT with Local Faster-Whisper Fallback

- `docker-compose.yml` + `.env.example`: added `GROQ_API_KEY` (optional) to `hub-wiki`; `VOICE_ENGINE_URL: http://voice-engine:8001` retained.
- `src/app/api/voice/stt/route.ts`: when `GROQ_API_KEY` is set, POSTs multipart audio to Groq `whisper-large-v3-turbo` (15s timeout, `language=en`, `response_format=json`) and returns `{ text, provider: 'groq' }`; on missing key, empty text, 429, timeout, or error it automatically falls back to `${VOICE_ENGINE_URL}/stt` returning `{ text, provider: 'whisper-local' }`; Gemini inline audio remains the last-resort fallback. Key is never logged or echoed.
- `src/app/api/health/route.ts`: added `sttPrimary: 'groq' | 'whisper-local'` based on `GROQ_API_KEY`.
- `tests/voice-api.test.ts`: added tests for the Groq primary path and automatic local-whisper fallback on 429/500.
- `npm run typecheck` → exits 0; `npm run lint` → exits 0; `npm test` → exits 0; `npm run build` → exits 0.

## Pass 9 — Rock-Solid Audible TTS, Live Call Transcript & Persisted Multi-Turn Chat

Status: **complete** (`npm run typecheck`, `npm run lint`, `npm test` 139/139 across 7 files, and `npm run build` all exit 0). Docker rebuild, live E2E verification, and git commit left to the orchestrator.

### Audible TTS playback (Web Audio decodeAudioData)

- `src/components/WikiChatWidget.tsx`: replaced the fragile `<audio>` + `createMediaElementSource` path (which stayed silent when the AudioContext was suspended) with Web Audio `decodeAudioData` playback: `POST /api/voice/tts` → `arrayBuffer()` → `ensureAudioContext()` / `resume()` → `decodeAudioData(arrayBuffer.slice(0))` → `AudioBufferSourceNode` → `AnalyserNode` → `ctx.destination` → `source.start(0)`. A `requestAnimationFrame` RMS loop reads `getByteTimeDomainData` and drives `audioLevel` (0..1) for exact lip-sync; `source.onended` and cleanup stop/disconnect nodes and reset `audioLevel` / `speakingId`.
- Added a single shared `audioCtxRef` with synchronous `unlockAudio()` called at the top of every user gesture handler: opening the chat/Call Mode, Mic start & stop, form submit / Send / Enter, starter question chips, per-message speaker buttons, Speak replies toggle, Unmute, and Switch to Text.
- `ttsEnabled` now defaults to `true`; Call Mode always speaks replies unless explicitly muted; per-message speaker clicks always play that answer. If AudioContext/decode fails, playback falls back to `new Audio(URL.createObjectURL(new Blob(..., { type: 'audio/wav' }))).play()` without `createMediaElementSource`. TTS failures or autoplay blocks surface a visible inline status/error banner in both Text Chat and Call Mode.
- Added `data-avatar-state` attributes on the floating widget, chat dialog, and Call Mode overlay for E2E speaking-state observation.

### Live Call Mode transcript & instant user feedback

- `src/components/WikiChatWidget.tsx`: voice flow now shows a subtle `Didn't catch that — tap mic and try again` status note for empty/inaudible STT, and appends the user's transcribed message immediately after `/api/voice/stt` returns (before `/api/chat` finishes) so Call Mode shows the user's words while the Guide is thinking.
- `src/components/CallModeOverlay.tsx`: replaced the single-turn caption box with a compact scrollable live transcript card (`max-h-[210px] sm:max-h-[240px] overflow-y-auto`) showing recent YOU / GUIDE turns, Grounded / Not in wiki badges, and clickable wiki + valleyofthecommons.com citation chips with no stray underlines; auto-scrolls smoothly to the newest turn/loading state; renders a crisp `Guide is thinking...` indicator beneath the latest user message; keeps notice and error banners visible.

### Persisted conversation memory & follow-up retrieval

- `src/components/WikiChatWidget.tsx`: persists the shared Text Chat / Call Mode messages array in `localStorage` under `votc_wiki_chat_v1` (capped at the last 50 messages); hydrates safely on mount inside an effect with shape validation (SSR-safe, tolerates corrupted storage); only writes after hydration so mount never wipes stored messages; Reset clears React state, removes the storage key, and stops playback.
- `src/lib/chat-grounding.ts`: exported `buildRetrievalQuery(question, history)` — standalone questions pass through unchanged, while short (<80 chars) or pronoun-heavy follow-ups (`it/that/they/there/this/those/…`) append the most recent user question and a 200-char snippet of the last assistant answer.
- `src/app/api/chat/route.ts`: retrieval (`findRelatedPages` + `findKeywordMatchedPages`) and the keyword fallback now use `buildRetrievalQuery(question, sanitizedHistory)`, while Gemini still receives the sanitized history + current question for strictly grounded multi-turn answers.
- `tests/chat-grounding.test.ts`: added 7 `buildRetrievalQuery` tests (standalone long query unchanged, no-history short query, pronoun follow-up, short follow-up enrichment, most-recent turn selection, 200-char assistant cap + user-only history, empty question).
- `npm run typecheck` → exits 0; `npm run lint` → exits 0; `npm test` → 7 test files, 139 tests passing; `npm run build` → exits 0.

## Pass 10 — Human Faster TTS, Groq-Primary Grounded Chat, Hands-Free VAD Call Mode & Mobile UI

Status: **complete** (`npm run typecheck`, `npm run lint`, `npm test` 145/145 across 7 files, and `npm run build` all exit 0). Docker rebuild, live verification, and git commit left to the orchestrator.

### More human & faster TTS (Edge-TTS primary, Piper fallback)

- `voice-engine/requirements.txt`: added `edge-tts`.
- `voice-engine/app.py`:
  - `GET /health` now returns `{ ok: True, stt: 'faster-whisper', stt_model: 'tiny.en', tts: 'edge-tts', ttsPrimary: 'edge-tts', ttsFallback: 'piper', voice: EDGE_TTS_VOICE, fallbackVoice: 'en_US-amy-medium' }` (default `EDGE_TTS_VOICE=en-US-AvaMultilingualNeural`).
  - `POST /tts` is now async: tries Edge-TTS (`EDGE_TTS_VOICE`, `EDGE_TTS_RATE` default `+12%`) streaming MP3 chunks into a bytearray under `asyncio.wait_for(..., timeout=8.0)` and returns `audio/mpeg` with `X-TTS-Provider: edge-tts`; on any exception, timeout, or empty output it falls back to local Piper (`en_US-amy-medium`) with `--length-scale 0.88` and returns `audio/wav` with `X-TTS-Provider: piper-local`.
- `src/app/api/voice/tts/route.ts`: passes through upstream `Content-Type` (defaulting to `audio/wav`) and `X-TTS-Provider` alongside `Cache-Control: no-store`.
- `src/components/WikiChatWidget.tsx`: HTMLAudioElement fallback now builds its Blob with the response `Content-Type` (default `audio/mpeg`); Web Audio `decodeAudioData` handles both MP3 and WAV.

### Faster grounded LLM with Groq primary

- `src/lib/chat-grounding.ts`: `ChatResponseBody["mode"]` adds `"groq"`; `ChatMode = "text" | "voice"`; `buildGroundedSystemPrompt(websiteText, wikiPages, mode = "text")` appends voice-mode instructions (natural warm spoken English, 1–3 crisp sentences, no markdown bullets / bold asterisks / raw URLs) while preserving strict grounding, exact JSON schema, and exact `REFUSAL_MESSAGE`.
- `src/app/api/chat/route.ts`:
  - Accepts optional `mode?: 'text' | 'voice'` in JSON and multipart FormData bodies.
  - Retrieval wraps `findRelatedPages` in a `Promise.race` with a 3000ms timeout (timer cleared in `finally`) so SQLite/keyword retrieval kicks in immediately if Qdrant/embeddings lag.
  - When `GROQ_API_KEY` is set, calls Groq Chat Completions first (`llama-3.3-70b-versatile` or `GROQ_CHAT_MODEL`, `temperature: 0.1`, `response_format: { type: 'json_object' }`, sanitized history, `AbortSignal.timeout(12_000)`), validates via `parseAndValidateChatResponse`, and returns `mode: 'groq'`; on 429/timeout/error automatically falls back to Gemini (`gemini-3.5-flash-lite`) and finally `buildFallbackChatResponse`. API keys are never logged or echoed.

### Hands-free real-time Call Mode with VAD + auto-relisten

- `src/components/WikiChatWidget.tsx`:
  - Opening Call Mode synchronously calls `unlockAudio()` and starts one persistent `getUserMedia({ audio: { echoCancellation, noiseSuppression, autoGainControl } })` stream kept open for the entire call and stopped only when Call Mode ends.
  - Continuous VAD loop on the live mic `AnalyserNode` (RMS threshold `0.045`, min speech `250ms`, silence `950ms`, max turn `20000ms`) records a `MediaRecorder` turn, marks speech detected, auto-stops on silence/max turn, sends to `/api/voice/stt`, appends the YOU message immediately, calls `/api/chat` with `mode: 'voice'`, synthesizes `/api/voice/tts`, and plays with avatar lip-sync; when playback ends it automatically starts the next VAD listening turn.
  - Center mic taps interrupt Guide TTS and start listening immediately, or finish+send an in-progress speech turn without waiting for silence. Added separate Mic Pause/Resume control (`MicOff`/`Mic`) distinct from Guide audio mute.
  - Missing/denied `getUserMedia` keeps Call Mode open with a subtle status notice instead of throwing or logging console errors.
- `src/components/CallModeOverlay.tsx`: wired `micPaused` / `onToggleMicPause`, `Listening…` / `Mic paused` status text, and interrupt-aware mic button labels.

### Mobile UI optimization (390×844)

- `src/components/GuideAvatar.tsx`: `call` avatar size is responsive `156px` mobile / `224px` at `sm+`.
- `src/components/CallModeOverlay.tsx`: root uses `h-[100dvh]` + safe-area `pt`/`pb`; concentric rings scale proportionally with a breakpoint hook and live inside a constrained `overflow-hidden` stage (no horizontal overflow on 390px); compact two-row mobile header (title+timer, status pill) without overlap; scrollable transcript card `min-h-[110px] max-h-[30dvh] sm:max-h-[240px]`; `min-h-[48px]` touch controls, icon-only mobile buttons (guide mute, mic pause, text chat, end call) fitting on one row.
- `src/components/WikiChatWidget.tsx`: mobile chat panel uses `fixed inset-x-2 bottom-2 top-16 sm:inset-auto sm:bottom-5 sm:right-5 sm:h-[560px] sm:w-[400px] max-w-full overflow-hidden` with safe-area bottom padding; floating launcher moved to `bottom-4 right-4` with compact mobile label and `max-w-[calc(100vw-2rem)]`.

### Tests & verification

- `tests/chat-grounding.test.ts`: added voice-mode prompt assertions plus Groq primary, Groq 429 → Gemini fallback, and Groq failure → keyword fallback route tests (verifying request payload, headers, model, and no key echo).
- `tests/voice-api.test.ts`: added TTS `audio/mpeg` + `X-TTS-Provider: edge-tts` passthrough and default `audio/wav` tests.
- `npm run typecheck` → exits 0; `npm run lint` → exits 0; `npm test` → 7 test files, 145 tests passing; `npm run build` → exits 0; `python3 -m py_compile voice-engine/app.py` → exits 0.

## Pass 11 — Live Belfry Events API Grounding

Status: **complete** (`npm run typecheck`, `npm run lint`, `npm test` 159/159 across 8 files, and `npm run build` all exit 0). Git commit left to the orchestrator.

### Live Belfry events module

- `src/lib/belfry-events.ts` (new):
  - `LiveBelfryEvent` type normalized from the real snake_case payload (`d`, `link`, `url`, `title`, `description`, `all_day`, `start`, `end`, `tz`, `location`, `online`, `status`, `website`, plus `going`/`going_count`/`attendees`, `hosts`/`hosted_by`, `tickets`) into `{ id, title, description, start, end, tz, allDay, location, online, status, url, website, goingCount, hosts, ticketsSummary }` with defensive handling for missing/odd values; ticket prices summarized as e.g. `Standard — 390 EUR`.
  - Default URL `BELFRY_EVENTS_URL?.trim() || "https://belfry.valleyofthecommons.com/api/v1/events"`, in-memory TTL cache (default `120_000` ms, overridable via `BELFRY_EVENTS_CACHE_TTL_MS`), exported `clearBelfryEventsCache()`.
  - `getLiveBelfryEvents()` fetches with `AbortSignal.timeout(3_000)` and `Accept: application/json`, never throws, and returns the last cached events on failure/timeout (stale-while-error) or `[]`.
  - `formatLiveEventsKnowledgeText(events)` emits a concise `Live Events from Belfry (valleyofthecommons.com/events)` section with dates, location/online, status, description excerpt, going count, hosts, ticket info, and exact event URL; `""` when empty.
  - `getLiveEventSources(events)` returns deduped `{ kind: "website", title, url }` sources using each event URL or the `https://valleyofthecommons.com/events` fallback.

### Chat grounding & route wiring

- `src/lib/chat-grounding.ts`:
  - `buildGroundedSystemPrompt(websiteText, wikiPages, mode = "text", liveEventsText = "")` injects the live events section right after website facts and adds strict live-event rules plus the new `citedUrls: string[]` JSON schema field (refusal includes `citedUrls: []`).
  - `parseAndValidateChatResponse(rawText, accessiblePages, liveEventSources = [])` validates `citedUrls` against the live event allowlist (from `getLiveEventSources`), drops unknown/duplicate URLs, accepts a grounded answer citing only a live event URL, and keeps strict refusal rules.
  - `buildFallbackChatResponse(question, websiteText, accessiblePages, liveEvents = [])` matches live event titles/locations by keyword, summarizes matching events, and returns their event URL sources.
  - Existing call signatures remain backward-compatible via optional trailing parameters.
- `src/app/api/chat/route.ts`: fetches `getLiveBelfryEvents()` in parallel with page retrieval, passes formatted live events text and event source allowlist to Groq/Gemini prompt construction and response validation, and passes live events into the keyword fallback path.

### Tests & verification

- `tests/belfry-events.test.ts` (new, 14 tests): snake_case parsing + odd/missing fields, custom URL, malformed/non-OK payloads, TTL caching + expiry, stale-on-error, `AbortSignal.timeout(3000)` timeout resilience, cache clearing, knowledge text/source formatting, prompt placement + `citedUrls` schema, live-event citation validation (live-only valid, unknown/duplicate dropped, refusal), fallback title/location matching, and `POST /api/chat` live-feed integration.
- `npm run typecheck` → exits 0; `npm run lint` → exits 0; `npm test` → 8 test files, 159 tests passing; `npm run build` → exits 0.

## 2026-12-22 — Low-Latency Voice + Barge-In, Smart Post Composer & Background Jobs, Local Ollama Curator

Status: **complete** (`npm run typecheck` exits 0; `npm test` → 10 test files, 197 tests passing). Not committed.

### Voice low-latency + barge-in upgrade

- `src/lib/voice-utils.ts`: added `splitTextForStreamingTts()` so replies are synthesized sentence-by-sentence in a pipelined queue (`WikiChatWidget` keeps a bounded number of TTS fetches in flight and plays chunks back-to-back), cutting time-to-first-audio.
- `src/app/api/voice/tts/route.ts`: upstream synthesis now aborts via `AbortSignal.any([request.signal, timeout])` when the client interrupts playback.
- `voice-engine/app.py`: Edge-TTS primary with a tighter 2.2s timeout; local fallback synthesizes in-memory through a preloaded `PiperVoice` (no per-request subprocess, lock-guarded) for faster offline TTS.
- `src/components/WikiChatWidget.tsx` + `CallModeOverlay.tsx`: real-time VAD barge-in while the guide is speaking (higher speech threshold `0.09`), immediate TTS/source abort on user speech or center-mic tap, visible `interrupted` voice state (1.2s), auto re-listen after playback, and mic pause/resume kept distinct from guide audio mute.
- `src/lib/chat-grounding.ts` + `src/app/api/chat/route.ts`: timeframe event-question refusal override (`buildEventTimeframeAnswer`) returns grounded "next upcoming event" answers from the live Belfry feed instead of a flat refusal.
- `tests/voice-api.test.ts` + `tests/belfry-events.test.ts`: added coverage for abort propagation, streaming TTS splitting, and live-event timeframe answers.

### 3-mode Smart Post Composer + persistent background jobs

- `src/components/SmartPostComposer.tsx` + `src/app/create/page.tsx`: Text / Voice / Video composer with Markdown Write|Preview editor, attachment upload, voice MediaRecorder capture/upload/pause, camera or upload walk-and-talk video, job hydration from `?jobId=`, annotated screenshot gallery, transcript panel, Smart Assist (`POST /api/posts/assist`), related-post cards, and Curator-driven Space & Category placement.
- `src/lib/post-jobs.ts`: SQLite `post_jobs` table (queued/processing/ready/failed, stage, progress, room/author, media path/URL, result JSON, error, seen-at) with `serializePostJob` emitting camelCase + snake_case aliases; `getMediaRoot()` under `${DATA_DIR}/media`.
- `src/lib/smart-post.ts`: detached voice pipeline (STT → structured Markdown draft → related posts) and video pipeline (ffmpeg audio extract → STT → keyframe extraction → Gemini vision analysis → Pillow-annotated screenshots → narrative Markdown → related posts), with deterministic fallbacks.
- Routes: `POST /api/posts/from-voice`, `POST /api/posts/from-video` (202 + background enqueue), `POST /api/posts/assist`, `GET /api/posts/jobs`, `GET /api/posts/jobs/[id]`, `POST /api/posts/jobs/[id]/seen`, `POST /api/posts/jobs/[id]/retry`, and `GET/HEAD /api/media/[...path]` with HTTP Range support and traversal guards.
- `src/components/PostJobsContext.tsx` + `PostJobsBell.tsx`: provider wired in `WikiShell`, 3s/20s adaptive polling, toast + browser notifications on ready/failed, unseen badge, mark-seen, retry, and shared job field helpers.
- `tests/smart-posts.test.ts`: job lifecycle, media range serving, assist, and voice/video pipeline tests.

### Local Dockerized Ollama Space & Category Curator agent

- `docker-compose.yml`: added `ollama` service (`ollama/ollama:latest`, `ollama_data` volume, healthcheck) and wired `hub-wiki` with `OLLAMA_URL=http://ollama:11434` and `LOCAL_AGENT_MODEL` (default `qwen2.5:1.5b`).
- `src/lib/curator.ts`: `categories` + `curator_actions` tables, lazy `wiki_pages.category_id` migration, five seeded starter categories, Ollama `/api/tags` status with background model pull, JSON chat classification with deterministic keyword fallback, taxonomy organizer (merge duplicates, refine descriptions, file uncategorized posts), and action logging.
- Routes: `GET /api/categories`, `GET /api/curator/status`, `POST /api/curator/classify`, `POST /api/curator/organize`, `GET /api/curator/logs`.
- `src/components/CuratorDrawer.tsx` (mounted in `TopBar`) shows model state, counts, taxonomy lists, organization pass with apply toggle, and recent actions; `SidebarNav` lists categories; composer auto-suggests space/category and calls `/api/curator/classify` after publish.
- `tests/curator.test.ts`: schema/seeding, model + fallback classification, organize pass, and API route tests.

### Integration audit fixes

- Verified JSON field alignment across posts/jobs APIs ↔ `PostJobsContext`/`PostJobsBell`/`SmartPostComposer` and curator/categories APIs ↔ `CuratorDrawer`/`SmartPostComposer`/`SidebarNav` (all matched; post jobs serialize both camelCase and snake_case).
- `SmartPostComposer` now sends `categoryId` on publish; `src/lib/wiki-input.ts` accepts optional `categoryId`/`category_id`, and `src/lib/db.ts` lazily persists it to `category_id` via `setWikiPageCategoryId()` (column created only when a categoryId is supplied, so `/api/wiki` POST behavior without it is unchanged).

### Verification

- `npm run typecheck` → `tsc --noEmit` exits 0.
- `npm test` → 10 test files, 197 tests passing.

## 2026-12-22 — Live E2E Verification & 3 Fixes

Status: **complete** (`npm run typecheck` exits 0; `npm test` → 10 test files, 200 tests passing). Not committed.

### Live E2E results

- Streams A–D complete.
- Docker image rebuilt; used `docker build --network=host` workaround for build-time DNS failure.
- Pulled local Ollama model `qwen2.5:1.5b`; curator status reports `ready`.
- Live checks passed: TTS ~2.5s (down from ~8s before), "events this week" question answered from live Belfry feed, voice/video post jobs reach `ready`, `/api/media` Range serving OK, curator status/classify/organize OK.

### Fixes

- `src/lib/smart-post.ts`: annotated frame labels/captions now deduplicate repeated adjacent words/phrases and strip a leading duplicate label from captions, producing clean headings like `### 2. Red control box — shown during the ongoing system demonstration.`; normalized label/caption stored on frames; related-post markdown uses the full title and `[Title](/wiki/slug)` links.
- `src/lib/curator.ts`: classify calls Ollama first with 20s timeout and JSON-format output, parses JSON tolerantly (fences/prose), returns `engine: "ollama" | "heuristic"`, and the heuristic fallback derives clean short topic names (e.g. `Solar Water Pump`) instead of suffixing titles with `Notes`/`Space` fragments.
- `tests/smart-posts.test.ts` + `tests/curator.test.ts`: added coverage for caption deduplication, full related-post links, clean fallback category naming, tolerant Ollama JSON parsing, and `engine` reporting.
- TTS latency fix: `voice-engine/app.py` now defaults to preloaded in-memory local Piper (`piper-local`, `audio/wav`) first with streaming chunk support preserved; Edge-TTS is opt-in via `TTS_ENGINE=edge-tts` (primary) or `TTS_EDGE_ENABLED=1` (fallback), `/health` reports the active engine order, and `tests/voice-api.test.ts` covers the Piper-first default; `npm run typecheck && npm test` → 10 files, 202 tests passing.
- Post-E2E regressions fixed: curator classify now uses a compact prompt with `keep_alive: "30m"`, `num_predict: 120`, JSON format, 45s timeout and a status-triggered warmup (plus `OLLAMA_KEEP_ALIVE=30m` on the ollama service; direct generate timed at 9.4s), and video frame sanitization preserves LLM labels/captions when vision indices are duplicated/out-of-range while retrying transient Gemini failures (with dedup intact); `npm run typecheck && npm test` → 10 files, 203 tests passing.
- Live-only regressions fixed (verified live): Ollama classify was truncated at `num_predict: 120` (`done_reason: "length"`) so JSON parsing returned `null` → heuristic; raised to 220 with truncated-JSON repair and id/slug matching in `findCategory`/`findSpace` (live `engine: "ollama"`, ~11.3s, category `Events & Gatherings`), and Gemini vision fell back because `gemini-3.5-flash-lite` returned HTTP 503 while the fallback `gemini-2.5-flash` is retired (404); switched vision fallback to `gemini-3-flash-preview` (live `analysis_source: "gemini"`, captions like `Red control box — housing the battery and controller is displayed.`); `npm run typecheck && npm test` → 10 files, 203 tests passing.

## 2026-12-22 — 3-Stream Follow-Up: ONNX Classifier, Pinned Sidebar, Owner/Steward Taxonomy CRUD

Status: **complete** (`npm run typecheck` exits 0; `npm test` → 11 test files, 217 tests passing). Not committed.

### Stream 1 — Fast local ONNX semantic classifier

- Replaced the ~11s Ollama 1.5B classifier with local ONNX semantic embeddings via `fastembed` (`BAAI/bge-small-en-v1.5`) baked into the `voice-engine` image.
- `voice-engine/app.py`: added `POST /embed` and `POST /classify` with a candidate embedding cache; live classify latency measured at 55–80ms warm, with accurate Space + Category routing.
- `docker-compose.yml`: Ollama moved to an optional `profile: ["ollama"]` (no longer started in the lean stack); `hub-wiki` wired to the voice-engine classify endpoint.

### Stream 2 — Pinned desktop sidebar + live category refresh

- `src/components/WikiShell.tsx` + `SidebarNav.tsx`: desktop left sidebar fixed to the viewport left edge (`x=0`, `w-64`, `top-14`, `bottom-0`) with a matching `lg:pl-64` content offset — zero empty left margin at 1920x1080.
- `SidebarNav` listens for `hub-taxonomy-changed` and refreshes categories live when Spaces/Categories are mutated.

### Stream 3 — Owner/steward taxonomy CRUD

- New routes: `GET/POST /api/spaces`, `GET/PATCH/DELETE /api/spaces/[id]`, `GET/POST /api/categories`, `GET/PATCH/DELETE /api/categories/[id]`, and `DELETE /api/rooms/[id]`.
- RBAC enforced (401 unauthenticated, 403 non-host/admin/steward); deletes safely unlink posts/categories rather than orphaning or cascading destructively.
- `src/lib/taxonomy.ts` shared validation/helpers; `src/lib/db.ts` + `src/lib/curator.ts` extended for space/category update/delete.
- UI: `CuratorDrawer.tsx` inline create/edit/delete for Spaces and Categories; `RoomsManagerClient.tsx` delete + color controls.
- `tests/taxonomy-crud.test.ts` (new, 11 tests): route authorization, validation, update/delete, and post/category unlinking.

### Verification

- `npm run typecheck` clean.
- `npm test` → 11 test files, 217/217 tests passing.
- 3-container lean stack healthy (`qdrant`, `voice-engine`, `hub-wiki`; `ollama` stopped).
- Live CRUD and classify verified end-to-end; 1920x1080 light/dark UI verified with 0 console errors.

## 2026-12-22 — Auth-Gated UI, API RBAC, Auto-Classification, Category Feed

Status: **complete** (`npm run typecheck` exits 0; `npm test` → 12 test files, 225/225 tests passing). Not committed.

### Auth-gated UI visibility

- Logged-out visitors get a clean Reddit-style public wiki: `CuratorDrawer`, `PostJobsBell`, `+ New post`, the Edit tab, and sub-post creation are hidden.
- Zero `/api/posts/jobs` polling when logged out (`PostJobsContext` gated on auth).
- Members see `+ New post` and the jobs bell but not Curator; hosts/admins see all Curator and taxonomy controls.

### Backend API RBAC alignment

- `/api/curator/{organize,classify,logs}` and `/api/posts/jobs*` now return 401 unauthenticated and 403 for unauthorized roles; public GET routes unchanged.

### Author-chosen or auto-classified Category & Space

- `SmartPostComposer` lets authors pick Category & Space, or leave them to auto-classification.
- `POST /api/wiki` defaults to local `bge-small-en-v1.5` auto-classification when omitted while preserving explicit author choices.

### Category feed & ordering

- Fixed left sidebar Categories are clickable and open a Reddit-style newest-first feed at `/categories/[slug]` (`CategoryFeedClient`).
- Posts Directory defaults to newest-first ordering.

### Verification

- `npm run typecheck` clean; `npm test` → 225/225 tests across 12 test files.
- `hub-wiki` Docker image rebuilt; all 3 containers healthy.
- 1920x1080 Playwright checks passed for light/dark, category, member, and owner flows with 0 console errors.

### 2026-12-22 — Removed article pill tab bar

- `WikiArticleClient.tsx`: removed the "Read | Sub-posts (N) | Edit | History" pill tab bar and the header divider that separated it; article pages always render the read view (body + sub-posts list).
- Removed unreachable sub-posts/history/edit tab views, revision-history fetching/state, and unused imports (`Tabs`, `Fragment`, `useRouter`, etc.). Kept a subtle "Edit" button in the article header for `canEdit` users linking to `/wiki/[slug]/edit`.
- `npm run typecheck` and `npm test` pass (12 files, 225/225 tests). Not committed.

### 2026-12-22 — Dynamic Qdrant-backed related posts

- Extracted related-page assembly into `src/lib/relatedPages.ts` (`buildRelatedPages`, injectable `getPageBySlug` / `listPages` / `findRelated`, optional `timeoutMs` default 1500ms).
- Order: explicit `page.relatedSlugs` → backlinks (deduped via `seen`, excludes self, published only) → if fewer than 4, `findRelatedPages` with `{ title, summary, content: markdownBody.slice(0, 4000), excludeSlug }` wrapped in `Promise.race` timeout + try/catch; fills up to 4 unique published matches resolved via `getWikiPageBySlug`. (Note: `WikiPage` exposes `markdownBody`, not `contentMarkdown`.)
- `src/app/wiki/[slug]/page.tsx` now calls `buildRelatedPages(page, { getPageBySlug, listPages: () => listWikiPages(), findRelated: findRelatedPages })`.
- API upsert check: `POST /api/wiki` and the update route (`PATCH /api/wiki/[slug]`, no `PUT` handler exists) already call `upsertWikiPageInQdrant` inside try/catch — left untouched.
- Added `tests/related-pages.test.ts` (5 tests: ordering/dedupe/filtering, semantic top-up + query payload, timeout, rejection, skip lookup when full).
- `npx tsc --noEmit` clean; `npm test` → 230/230 tests across 13 files. Not committed.

## 2026-12-22 — Inventory Shelf, Read-Aloud TTS, Events Timeline

Status: **complete** (`npx tsc --noEmit` exits 0; `npm test` → 262/262 tests passing). Not committed.

### 1. 2D Visual Shelf Inventory (`/inventory`)

- `src/lib/inventory.ts` + `src/lib/db.ts`: SQLite `inventory_categories` and `inventory_items` tables, seeded with 5 Valley of the Commons categories.
- RBAC REST APIs under `src/app/api/inventory/`; `/inventory` page (`InventoryShelfClient.tsx`) renders framer-motion swipeable shelves and an item detail drawer.
- AI chat grounded with inventory context (`src/lib/chat-grounding.ts`); `tests/inventory.test.ts` added.

### 2. Article Read-Aloud TTS Player

- New `src/components/ArticleReadAloud.tsx` wired into `WikiArticleClient.tsx`: chunked playback with prefetch, client-side speed control 0.75x–2.0x.
- Server-side ffmpeg semitone pitch shift -4..+4 in `voice-engine/app.py` and `/api/voice/tts`.
- `tests/read-aloud.test.ts` added.

### 3. Events Timeline (`/timeline`)

- `src/lib/timeline.ts` combines live Belfry events, wiki event posts, and Valley of the Commons milestones; `GET /api/timeline`; `/timeline` page (`EventsTimelineClient.tsx`).
- `tests/timeline.test.ts` added.

### Navigation & Verification

- `SidebarNav.tsx` updated with Inventory and Timeline links.
- `npx tsc --noEmit` → 0 errors; `npm test` → 262/262 Vitest tests passing.

## 2026-12-22 — Inventory Shelf v2 Redesign

Status: **complete** (`npx tsc --noEmit` exits 0; `npm test` → 16 test files, 262/262 tests passing). Not committed.

### Workshop cabinet shelves (`InventoryShelfClient.tsx`)

- Compact single-bar header (title, subtitle, pill search, status legend, owner controls) with the category pill rail and `<` `>` arrows directly beneath; cabinet sits above the fold.
- Category view renders a framed oak workshop cabinet (`src/app/globals.css`: `.inv-cabinet`, `.inv-cabinet-back` with pegboard dot grid, `.inv-plank` 3D beveled oak / dark-mode smoked walnut, side brackets, brass/forest `.inv-nameplate` shelf tags).
- Slot grid `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5`; remaining row columns filled with recessed `.inv-empty-slot` silhouettes based on measured column count.
- Item cards: 68–74px color artwork, elliptical contact shadow, quantity badge, glowing status dot (emerald/amber/coral), compact nameplate, hover `-translate-y-1.5 scale-[1.03]` with role/location micro-hint.
- Preserved Framer Motion spring slide, drag/swipe, arrows, pills, Left/Right keys, search, category/item CRUD dialogs, and APIs.

### Item artwork (`src/components/InventoryItemArtwork.tsx`)

- New multi-color inline SVG illustrations (terracotta, brass, forest green, slate, wood, cream) for all 26 seeded items plus category and default fallbacks, matched by item name/id/icon keywords.

### Detail drawer

- Large hero artwork on a mini recessed shelf plinth, then location/space/quantity/status tiles, access/role badge, description, prerequisites, setup notes, linked wiki CTA, status controls for signed-in members, and read-only notice for logged-out visitors; owner edit/delete preserved.

### Verification

- `npx tsc --noEmit` clean; `npm run lint` clean; `npm test` → 262/262 passing; `/inventory` SSR smoke-tested with HTTP 200 and workshop markup.

## 2026-12-22 — Inventory Illustrated PNG Artwork

- `src/lib/inventory.ts`: exported `INVENTORY_ITEM_IMAGE_URLS` (all 26 seeded item names → `/images/inventory/<file>.png`), seeded each item's `imageUrl` from it, and added idempotent `migrateInventoryImages(db)` run from `ensureInventoryTables` — ensures `inventory_items.image_url` exists (`ALTER TABLE` for legacy DBs) and backfills NULL/empty values for seeded names without touching custom URLs.
- `src/components/InventoryShelfClient.tsx`: `ItemVisual` renders transparent PNGs with `object-contain object-bottom`, drop-shadow, and `onError` fallback to `InventoryItemArtwork`; shelf slots sized 88–100px and drawer hero plinth 208–220px, bottom-aligned above the existing elliptical contact shadow.
- `Dockerfile` already copies `public/` into the runtime runner image (verified, no change needed).
- Added migration/seeding tests in `tests/inventory.test.ts`. `npx tsc --noEmit` clean; `npm test` → 16 files, 265/265 passing. Not committed.

## 2026-12-23 — Dual Auth, RBAC, Supabase Persistence & Cloud-Primary Fallback

Status: **complete** (`npm run typecheck` exits 0; `npm run build` exits 0 with no warnings; `npx vitest run` → 17 test files, 270/270 tests passing). Not committed.

### Dual Auth (Supabase Google/Email + Belfry OIDC)

- New `/login` page (`LoginClient.tsx`) offering Google OAuth, email + password sign-in/sign-up, and Belfry OIDC.
- Supabase Auth session sync in `src/lib/unified-auth.ts`, `/api/auth/supabase/callback`, `/api/auth/supabase/sync`, and cookie refresh in `src/middleware.ts`.
- Unified session resolution merges Supabase Auth, Belfry OIDC/demo cookies, and persisted `hub_users` records; `GET /api/auth/session` exposes `role`, `approved`, `canEdit`, `canManageRooms`, `canManageUsers`, and `authProvider`.
- TopBar sign-in links now route to `/login`; sign-out calls `POST /api/auth/logout`, refreshes session state, and clears Supabase + Belfry cookies.

### RBAC & Admin Users UI

- Roles: `viewer`, `member`, `editor`, `host`, `admin`. **Members are view-only** — editor/host/admin may write to posts, rooms/spaces, categories, inventory, curator, uploads, and post jobs.
- `ADMIN_EMAILS` (default `samer.samm12@gmail.com`) auto-promotes to `role="admin"`, `approved=true` on login; all other emails start as `role="member"`, `approved=false`.
- `/admin/users` (`AdminUsersClient.tsx`) lists hub users with provider badges, role filters, stats, inline role changes, and approval toggles.
- `GET /api/admin/users` and `PATCH /api/admin/users/[id]` enforce 401 unauthenticated, 403 non-admin, 200 admin, with self-demotion/self-revocation safeguards.
- UI wiring: admin-only "Users" / "Admin · Users" links in TopBar and SidebarNav; `MemberViewOnlyBanner` on home; create/edit/delete/curator/room/inventory controls hidden or disabled for view-only members and unauthenticated visitors (inventory status updates now require editor access).

### Supabase Postgres Persistence

- `src/lib/pg.ts` mirrors SQLite writes to Supabase Postgres when `DATABASE_URL` is set and hydrates cold-started instances on read; no-op when unset so local SQLite/tests behave as before.
- `hub_users`, wiki pages/revisions, categories, spaces, curator actions, inventory, and post jobs persist through the Postgres sync layer.

### Cloud-Primary → Local-Fallback AI

- Voice STT and chat use cloud providers first (Groq primary; Gemini secondary for chat), automatically falling back to the local voice engine / grounded local answers on 429, 500, 503, or quota errors.
- Shared fallback client (`src/lib/fallback-fetch.ts`) injects `X-Fallback-Token` for local fallback services.

### Build, Lint & Tests

- Removed taxonomy namespace-import webpack warning (`src/lib/taxonomy.ts` now calls `listCategories()` directly) and unused `VIEW_ONLY_MESSAGE` import in `/api/admin/reindex`.
- Tightened base64url signature verification to reject non-canonical encodings.
- Updated RBAC test expectations for view-only members and added `tests/dual-auth-rbac.test.ts` covering admin email promotion, member defaults, Admin Users API RBAC/approval/self-demotion, and member 403 vs editor/admin success on `POST /api/wiki`.
- Verification: `rm -rf .next && npm run typecheck && npm run build` → exit 0, zero errors/warnings; `npx eslint src tests` → 0 errors; `npx vitest run` → 270/270 passing.

## 2026-12-23 — Multi-Agent Hardening Run: Auto-Approve, Scraped-Only Content & Mobile Optimization

Status: **complete** (`npm run typecheck`, `npm run lint`, `npm test` → 18 files / 273 passing, `npm run build` clean). Multi-agent run combined three tracks: auto-approval for new sign-ins, scraped-only content enforcement, and a strict mobile-first UI pass.

### Auto-Approve & Scraped-Only Content Tracks

- Auto-approve track updates new-user provisioning/approval defaults across auth and admin flows.
- Scraped-only content track ensures imported/scraped wiki content is the only content source surfaced by ingestion and curator flows.

### Mobile Optimization (375px / 390px, light + dark, no desktop regression)

- `src/app/globals.css`: set `max-width: 100%` + `overflow-x: clip` on `html`/`body`, media `max-width: 100%`, `.wiki-prose` `max-width: min(72ch, 100%)` + `overflow-wrap: anywhere`, scrollable `.wiki-prose table` and `pre` with touch scrolling, smaller mobile prose type/spacing, and `.no-scrollbar` utility for horizontal pill rails.
- `WikiShell.tsx` / `TopBar.tsx` / `SidebarNav.tsx`: overflow-clipped shell, compact mobile header with 40px tap targets, shortened labels and hidden secondary actions below `sm`/`lg`, mobile `Sheet` drawer constrained to `w-[280px] max-w-[calc(100vw-2rem)]`, larger mobile nav row heights (`min-h-[44px]`) and safer mobile padding.
- `MainPageClient.tsx`, `CategoryFeedClient.tsx`, `RoomsManagerClient.tsx`, `DashboardClient.tsx`, `EventsTimelineClient.tsx`: `min-w-0`/`break-words` on flex and grid children, single-column mobile layouts with `sm:`/`lg:` expansion, horizontally scrollable category/sort/filter pills, wrap/stack mobile action bars, scrollable tables with `no-scrollbar`, and compact mobile padding/headings.
- `InventoryShelfClient.tsx`: overflow-safe header/actions, `min-w-0` root, mobile-sized category controls and drawers, and polished dashed empty states for empty inventory categories/shelves.
- `WikiArticleClient.tsx`, `WikiEditorClient.tsx`, `SmartPostComposer.tsx`: readable `prose max-w-none break-words` article content, overflow wrappers around markdown, wrapping/stacking action and parent-post bars, scrollable editors/pill rails, and single-column mobile layout grid.
- `AdminUsersClient.tsx`: mobile stacked user cards below `md` with provider badge, full-width role select, approval toggle, feedback and last-seen; desktop table preserved at `md+` with scrollable wrapper; compact header and horizontal role-filter pills.
- `SearchModal.tsx` / `WikiChatWidget.tsx`: mobile panel constrained to `w-[calc(100vw-1.5rem)] max-w-md` and `max-h-[80dvh]`, safe bottom/right spacing, scrollable results/message panes, and `min-w-0 break-words` bubbles.
- Verification: Playwright checks at 375px and 390px confirmed `document.documentElement.scrollWidth <= window.innerWidth` across home, article, spaces, inventory, timeline, create, admin users, and login routes, plus mobile nav (`280px` sheet, `40px` close target, `44px` links), search modal (`366px` within viewport), and chat panel (`366px` at 390px, `max-h-[80dvh]`). `npm run typecheck`, `npm run lint`, `npm test` (18 files / 273 passing), and `npm run build` all pass.
