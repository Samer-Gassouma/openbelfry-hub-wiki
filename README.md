# OpenBelfry Next.js Starter

A clean, production-quality **Next.js 15 (App Router, TypeScript)** starter for **Sign in with Belfry** and **one-click CSV/JSON data export**.

It implements Belfry's real OAuth 2.0 Authorization Code + PKCE (S256) flow, keeps the session in a signed HttpOnly cookie, renders a developer-focused dashboard, and lets a signed-in member download their passes, profile, or a flat table of everything in a single click.

- No UI framework, no auth SDK, no client-side Belfry API calls.
- Three runtime dependencies: `next`, `react`, `react-dom`.
- 84 automated tests across PKCE/discovery/token exchange, session signing, RFC 4180 CSV/JSON export, and API routes.

---

## Quick start (5 minutes)

**Prerequisites:** Node.js 20.9+ (Node 20 LTS, 22 LTS, or 24+; tested on Node 25) and npm.

```bash
git clone https://github.com/openbelfry/openbelfry-nextjs-starter.git
cd openbelfry-nextjs-starter

cp .env.example .env.local

# Generate a signing secret, then paste it into SESSION_SECRET in .env.local
openssl rand -hex 32

npm install
npm run dev
```

Open **http://localhost:3000**.

1. Click **Try Demo Session** to explore the dashboard and export flow immediately with realistic local data.
2. Or click **Sign in with Belfry** to start the real flow against `valleyofthecommons.com`. The first sign-in from an unapproved app creates an admin approval request; see [Admin approval](#admin-approval-8550--8551).

> Replace the clone URL with your fork if you are working from a copy. The demo button appears only when `NEXT_PUBLIC_BELFRY_DEMO_MODE=true`.

### Verify everything locally

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest run (84 tests)
npm run lint        # eslint .
npm run build       # production build
npm start           # serve the production build on :3000
```

---

## Environment variables

Copy `.env.example` to `.env.local` and adjust:

| Variable | Default in `.env.example` | Required | Purpose |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_BELFRY_DOMAIN` | `valleyofthecommons.com` | Yes | Community domain used for `https://<domain>/.well-known/belfry.json` discovery and fallback endpoints. |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | Yes | Public origin of this app. Must match the `redirect_uri` Belfry sees: `<origin>/api/auth/callback`. No trailing slash. |
| `BELFRY_CLIENT_ID` | `openbelfry-nextjs-starter` | Yes | OAuth `client_id` sent to `/connect/authorize` and `/connect/token`. |
| `BELFRY_API_URL` | *(empty)* | No | Overrides `api.base` from discovery (and therefore `/api/v1/me` in session metadata). Empty uses discovery. |
| `SESSION_SECRET` | `replace-with-32-byte-random-hex` | Yes | HMAC-SHA256 key for cookie signing. Use `openssl rand -hex 32`. In production, a missing, placeholder, or shorter-than-32-character secret is rejected. |
| `NEXT_PUBLIC_BELFRY_DEMO_MODE` | `true` | No | Enables **Try Demo Session** and `POST /api/auth/demo`. Set to `false` in production unless you want public demo access. Changing it requires a restart/rebuild. |

Notes:

- `NEXT_PUBLIC_*` values are read by the browser-facing build. Restart `next dev` after changing them, and redeploy after changing them on Vercel.
- Cookies get the `Secure` attribute automatically when `NEXT_PUBLIC_APP_URL` starts with `https://`. Plain `http://localhost` cookies are not `Secure` so local development works.
- Pick one local origin and stay on it. `http://localhost:3000` and `http://127.0.0.1:3000` are different cookie jars; mixing them loses the OAuth transaction cookie.

---

## How Sign in with Belfry works

The protocol below was verified against Belfry's onboarding service (`connect.py`, `discovery.py`, and `apps.py`).

### 1. Discovery

`discoverBelfry(domain)` requests:

```http
GET https://<domain>/.well-known/belfry.json
Accept: application/json
```

The document advertises `name`, `api`, `relays`, and `sign_in.connect.{authorize, token, logout}`. If discovery fails, returns a non-2xx status, or returns invalid JSON, the starter falls back to:

| Endpoint | Fallback |
| --- | --- |
| Authorize | `https://belfry.<domain>/connect/authorize` |
| Token | `https://belfry.<domain>/connect/token` |
| Logout | `https://belfry.<domain>/connect/logout` |
| API base | `https://belfry.<domain>/api/v1` |

Live values override fallbacks field by field. Only the fields needed after sign-in are stored in the session cookie (see `compactDiscovery`) so the cookie stays well below the 4 KB browser limit.

### 2. Authorize redirect (PKCE S256)

`GET /api/auth/login`:

1. Generates a 43-character PKCE `code_verifier` (`generateCodeVerifier`), its `code_challenge = BASE64URL(SHA256(verifier))` (`generateCodeChallenge`), and a random `state` (`generateState`).
2. Seals `{ state, codeVerifier, redirectUri, domain }` into the signed HttpOnly cookie `belfry_oauth_tx` (10-minute TTL, `SameSite=Lax`).
3. Redirects the browser to:

```http
GET https://belfry.<domain>/connect/authorize
  ?client_id=<BELFRY_CLIENT_ID>
  &redirect_uri=<NEXT_PUBLIC_APP_URL>/api/auth/callback
  &state=<state>
  &code_challenge=<S256 challenge>
  &code_challenge_method=S256
```

There is no client secret. At `belfry.<domain>` the member signs in with an e-mail code or passkey.

### 3. Callback and token exchange

Belfry redirects back to `GET /api/auth/callback?code=...&state=...`, or with `?error=login_required` (for example after a silent `prompt=none` attempt).

The callback:

1. Rejects unexpected error codes, missing/expired transaction cookies, missing parameters, or a state mismatch. Errors redirect to `/?error=<code>` and clear the transaction cookie.
2. Attempts discovery again (falling back to protocol defaults).
3. Posts JSON to the token endpoint:

```http
POST https://belfry.<domain>/connect/token
Content-Type: application/json

{
  "grant_type": "authorization_code",
  "code": "<code>",
  "client_id": "<BELFRY_CLIENT_ID>",
  "redirect_uri": "<NEXT_PUBLIC_APP_URL>/api/auth/callback",
  "code_verifier": "<verifier from the signed transaction cookie>"
}
```

4. Receives:

```json
{
  "bunker_url": "bunker://...",
  "token_type": "bunker",
  "pubkey": "<64-hex>",
  "npub": "npub1..."
}
```

5. Seals a session cookie and redirects to `/dashboard` with `303`.

Token-endpoint failures return `{ "error": "<code>" }` with a 4xx status. The callback maps those (for example `app_not_approved`, `invalid_grant`, `own_key`, `key_taken`) to safe `/?error=<code>` redirects and never reflects raw upstream text.

### 4. Signed session cookie

`belfry_session` is a compact token:

```text
v1.<base64url(JSON payload)>.<base64url(HMAC-SHA256("v1." + payload, SESSION_SECRET))>
```

- `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` on HTTPS origins.
- 8-hour TTL (`exp`). Expiry is enforced both by cookie `Max-Age` and inside the signed payload.
- Signatures are checked with `crypto.timingSafeEqual` before any payload is parsed. Tampered, truncated, wrong-secret, and expired tokens are rejected.
- The OAuth transaction uses the same sealing primitive with a separate payload shape and a 10-minute TTL.
- The session stores only what the app needs: identity, profile metadata, passes, bunker URL, and compact discovery metadata.

> The cookie is signed, not encrypted. It contains the `bunker_url`, which is a bearer credential for the signer. Keep `SESSION_SECRET` strong, serve the app over HTTPS in production, and move sessions to an encrypted server-side store before scaling to many users.

### 5. Sign out

- `POST /api/auth/logout` clears `belfry_session` and `belfry_oauth_tx`, then returns `{ ok: true, logoutUrl }`. `logoutUrl` is `https://belfry.<domain>/connect/logout?return_to=<NEXT_PUBLIC_APP_URL>`; navigate to it if you also want to end the central Belfry session.
- `GET /api/auth/logout` clears cookies and redirects to `/?signed_out=1`.
- `GET /api/auth/logout?redirect=belfry` clears cookies and redirects to Belfry's `/connect/logout` with `return_to`. Belfry only honors `return_to` for an app it has approved; otherwise it sends the browser to its own home page.

---

## Admin approval (8550 / 8551)

Localhost callbacks are first-class in Belfry's app identity (`apps.app_uri`): the callback is normalized to a URI without query or fragment, and `http://` is allowed only for `localhost` and `127.0.0.1`. Other apps must use `https://`. Private IPs and arbitrary custom schemes are not accepted; the custom schemes Belfry allows are reserved for its own native apps.

That does **not** mean the app is approved:

1. **Kind 8550 — approval request.** When a member tries to sign in to an app nobody has approved, Belfry records a request event on the community relay and the sign-in page shows a pending state.
2. **Kind 8551 — approval.** A Belfry admin approves the app from `https://belfry.<domain>/apps` (or adds it there directly). Withdrawals use kind 8552.
3. **Next sign-in succeeds.** Once approved, `/connect/authorize` issues a code and redirects to `http://localhost:3000/api/auth/callback?code=...&state=...`.

For local development the app URI is `http://localhost:3000/api/auth/callback`. For a deployment it is `https://your-app.example/api/auth/callback`. An approval covers that exact app URI; approving localhost does not approve production, and vice versa.

Until approval, use **Try Demo Session**. Once approved, restart the sign-in from the landing page.

---

## CORS and server-side calls

Belfry's JSON APIs enforce `API_CORS_ORIGINS` for browser cross-origin requests. This starter avoids that entirely:

- The browser only talks to this app's same-origin `/api/*` routes.
- Discovery and the token exchange run server-side inside Next.js Route Handlers.
- `/api/belfry/me` and `/api/belfry/export` read the signed session cookie server-side and never call Belfry from the browser.

If you add server-side Belfry API calls, keep them in Route Handlers or Server Components. Do not add broad CORS rules to this app to work around Belfry's API CORS policy.

---

## Member and pass data

Belfry's `GET /api/v1/me` returns:

```json
{
  "pubkey": "<64-hex>",
  "npub": "npub1...",
  "member": true,
  "steward": false,
  "nip05": "name@domain",
  "email": "member@example.org",
  "passes": [
    {
      "id": 2041,
      "state": "active",
      "tier": "Steward Circle",
      "date_start": "2026-01-01",
      "date_end": "2026-12-31",
      "payment": "paid",
      "tokens": 240
    }
  ]
}
```

`BelfryPass`, `BelfryMe`, and the session fields in `src/lib/types.ts` mirror this shape.

**Important:** the token exchange returns only `bunker_url`, `token_type`, `pubkey`, and `npub`. `GET /api/v1/me` is protected by NIP-98 (a signed Nostr authorization event), which requires a NIP-46 client using the bunker connection. This starter intentionally does not ship a NIP-46 implementation, so a real sign-in session starts with:

- `member: false`, `steward: false`, `nip05: null`, `email: null`, `passes: []`
- the identity and bunker URL returned by `/connect/token`
- compact discovery metadata

The dashboard explains this when `passes` is empty. The demo session is fully populated with two passes so the table, previews, and exports can be exercised end to end. To populate real passes, sign your app's NIP-98 request through the bunker URL and merge the `/api/v1/me` response into the session before sealing it in `src/app/api/auth/callback/route.ts`.

`resolveNip05(identifier)` is included in `src/lib/belfry-auth.ts` for verifying `name@domain` through `https://<domain>/.well-known/nostr.json?name=<name>`. It returns the lowercase hex pubkey or `null`.

---

## API routes

| Route | Method | Auth | Behavior |
| --- | --- | --- | --- |
| `/api/auth/login` | `GET` | Public | Discovers endpoints, creates PKCE + state, sets `belfry_oauth_tx`, redirects to Belfry `/connect/authorize`. |
| `/api/auth/callback` | `GET` | OAuth transaction cookie | Validates state, exchanges code at `/connect/token`, sets `belfry_session`, redirects to `/dashboard` or `/?error=<code>`. |
| `/api/auth/demo` | `POST` | Public when enabled | Creates a signed demo session. Returns `403 { error: "demo_disabled" }` when `NEXT_PUBLIC_BELFRY_DEMO_MODE` is not `true`. |
| `/api/auth/logout` | `POST` | Optional | Clears local cookies and returns `{ ok, logoutUrl }`. |
| `/api/auth/logout` | `GET` | Optional | Clears local cookies and redirects to `/?signed_out=1` or, with `?redirect=belfry`, to Belfry `/connect/logout?return_to=...`. |
| `/api/belfry/me` | `GET` | Session | `401` when unauthenticated. Otherwise returns `{ authenticated, mode, user, profile, passes, activePass, passCount, hasBunkerConnection, discovery, session }`. Never returns the bunker URL. |
| `/api/belfry/export` | `GET` | Session | `401` when unauthenticated. Returns an attachment download; see below. |

All API responses send `Cache-Control: no-store`. Demo sessions are invalidated automatically when demo mode is turned off.

### Export endpoint

```http
GET /api/belfry/export?format=csv|json&dataset=passes|profile|all&fields=comma,separated,keys
```

| Parameter | Default | Values |
| --- | --- | --- |
| `format` | `csv` | `csv`, `json` |
| `dataset` | `all` | `passes`, `profile`, `all` |
| `fields` | all dataset columns | Comma-separated column keys. Unknown keys are ignored, duplicates removed, order preserved. If any `fields` parameter is present but no valid keys remain, the route returns `400 invalid_fields`. |

Responses:

- `Content-Type: text/csv; charset=utf-8` or `application/json; charset=utf-8`
- `Content-Disposition: attachment; filename="belfry-<dataset>-<UTC timestamp>.csv|json"`
- `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`
- `400` with `{ error: "invalid_format" | "invalid_dataset" | "invalid_fields", message }` for bad queries
- `401` with `{ error: "unauthenticated", message }` without a valid session

---

## Datasets and export customization

All export logic lives in `src/lib/export.ts` and is shared by the dashboard preview and the download route, so what the browser previews is byte-for-byte what gets downloaded (apart from the JSON trailing newline added by the route).

| Dataset | Rows | Columns |
| --- | --- | --- |
| `all` | One row per pass; if there are no passes, one row with null `pass_*` columns | `pubkey, npub, nip05, email, auth_mode, member, steward, name, display_name, about, picture, website, pass_count, pass_id, pass_state, pass_tier, pass_date_start, pass_date_end, pass_payment, pass_tokens, pass_active` |
| `passes` | One row per pass (`[]` when none) | `id, state, tier, date_start, date_end, payment, tokens` |
| `profile` | One row | `pubkey, npub, nip05, email, auth_mode, member, steward, name, display_name, about, picture, website, pass_count, active_pass` |

Export rules:

- **CSV** follows RFC 4180 with CRLF (`\r\n`) line endings and a trailing CRLF. Cells containing commas, double quotes, CR, or LF are wrapped in double quotes and embedded quotes are doubled. `null`/`undefined` become empty cells. Objects and arrays are serialized as compact JSON before escaping. `Date` values become ISO 8601 strings.
- **JSON** is an array of row objects, pretty-printed with two spaces. Field selection controls both keys and key order. `passes` with no passes exports `[]`; CSV exports the header row only.
- `all` is a flat table: profile columns repeat on every pass row. `pass_active` is `true` only for the pass whose `state` is `active`.
- The **bunker URL is never exported**. It is deliberately absent from `flattenSessionForExport` and the `/api/belfry/me` response.
- When `toCsv(rows)` is called without `columns`, the column list is the union of row keys in first-seen order.

### Add or change a field

1. Add an entry to the relevant dataset's `fields` array in `EXPORT_DATASETS` in `src/lib/export.ts`.
2. Emit the key from `profileRow()`, `passFields()`, or the `all` mapping in `flattenSessionForExport()`. Profile fields added to `all` must also be copied into the `base` object there.
3. Add a test in `tests/export.test.ts`. The test that compares flattened row keys with `DATASET_FIELDS` will catch mismatches, and both the dashboard and the API pick up the new field automatically.

### Add a dataset

1. Extend `ExportDataset` in `src/lib/types.ts`.
2. Add a definition to `EXPORT_DATASETS`, add the key to `DATASET_FIELDS`, and add it to `DATASET_VALUES` in `src/lib/export.ts`.
3. Add a branch in `flattenSessionForExport()`.
4. Add coverage in `tests/export.test.ts` and `tests/api-routes.test.ts`.

---

## Project structure

```text
openbelfry-nextjs-starter/
├── .env.example
├── .gitignore
├── Dockerfile
├── README.md
├── VIDEO_WALKTHROUGH.md
├── ORCH_LOG.md
├── next.config.ts
├── eslint.config.mjs
├── vitest.config.mts
├── package.json
├── tsconfig.json
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── auth/{login,callback,demo,logout}/route.ts
│   │   │   └── belfry/{me,export}/route.ts
│   │   ├── dashboard/page.tsx
│   │   ├── globals.css
│   │   ├── icon.svg
│   │   ├── layout.tsx
│   │   └── page.tsx
│   ├── components/
│   │   ├── BrandMark.tsx
│   │   ├── DashboardClient.tsx
│   │   └── DemoSignInButton.tsx
│   └── lib/
│       ├── active-session.ts
│       ├── auth-errors.ts
│       ├── belfry-auth.ts
│       ├── config.ts
│       ├── demo-data.ts
│       ├── export.ts
│       ├── session.ts
│       └── types.ts
└── tests/
    ├── api-routes.test.ts
    ├── belfry-auth.test.ts
    ├── export.test.ts
    └── session.test.ts
```

---

## Testing

```bash
npm test
```

| File | Covers |
| --- | --- |
| `tests/belfry-auth.test.ts` | RFC 7636 S256 vector, verifier/state generation, discovery fallback and merge, compact discovery, authorize URL, token exchange (mocked fetch, JSON body, error codes), logout URL, NIP-05 resolution. |
| `tests/session.test.ts` | Seal/unseal round-trip, expiry boundary, future-issued rejection, payload/signature tampering, wrong secret, OAuth transactions, cookie flags, production secret enforcement, 4 KB cookie footprint. |
| `tests/export.test.ts` | RFC 4180 escaping (commas, quotes, CR/LF, nulls, objects, arrays), CSV header inference, labeled columns, JSON pretty/compact, dataset flattening, field selection, URLs, filenames, bunker URL exclusion. |
| `tests/api-routes.test.ts` | Demo enabled/disabled, `/api/belfry/me` 401/200, export 401/200 CSV+JSON headers and bodies, validation errors, login → callback PKCE end-to-end with mocked fetch, state mismatch, expired transaction, token error mapping, logout POST/GET, Secure cookies, expired sessions. |

`npm run lint` uses ESLint 9 with `next/core-web-vitals` and `next/typescript`. `npm run build` runs Next's type check and lint step as well.

---

## Deployment

### Vercel

1. Import the repository into Vercel. Framework preset: **Next.js**. Build command `npm run build`, output handled automatically.
2. Set environment variables for Production (and Preview if desired):
   - `NEXT_PUBLIC_BELFRY_DOMAIN` — your community domain.
   - `NEXT_PUBLIC_APP_URL` — `https://<your-production-domain>` (no trailing slash).
   - `BELFRY_CLIENT_ID` — a stable client id for this app; changing it changes how requests are attributed.
   - `SESSION_SECRET` — 64 hex characters from `openssl rand -hex 32`.
   - `NEXT_PUBLIC_BELFRY_DEMO_MODE` — `false` unless you intentionally want public demo sessions.
   - `BELFRY_API_URL` — optional; leave empty to use discovery.
3. Redeploy after changing any `NEXT_PUBLIC_*` value.
4. Sign in once from the production URL so Belfry records a kind 8550 request for `https://<your-production-domain>/api/auth/callback`, then have an admin approve it at `https://belfry.<domain>/apps`. Preview deployments have different callback URLs and need their own approval.

### Docker

The included `Dockerfile` builds the app on `node:22-alpine`, installs production dependencies only in the runtime stage, and runs `next start` as a non-root user.

```bash
docker build \
  --build-arg NEXT_PUBLIC_BELFRY_DOMAIN=valleyofthecommons.com \
  --build-arg NEXT_PUBLIC_APP_URL=http://localhost:3000 \
  --build-arg NEXT_PUBLIC_BELFRY_DEMO_MODE=true \
  -t openbelfry-nextjs-starter .

docker run --rm -p 3000:3000 \
  -e SESSION_SECRET="$(openssl rand -hex 32)" \
  -e NEXT_PUBLIC_BELFRY_DOMAIN=valleyofthecommons.com \
  -e NEXT_PUBLIC_APP_URL=http://localhost:3000 \
  -e NEXT_PUBLIC_BELFRY_DEMO_MODE=true \
  -e BELFRY_CLIENT_ID=openbelfry-nextjs-starter \
  openbelfry-nextjs-starter
```

- `NEXT_PUBLIC_*` values are baked at build time; rebuild the image when they change. Pass the same values at runtime so server-rendered pages agree with the build.
- Put a TLS-terminating reverse proxy in front in production and set `NEXT_PUBLIC_APP_URL` to the public HTTPS origin.
- The container serves on `0.0.0.0:3000` and exposes a health-friendly `/` landing page.

### Production checklist

- [ ] `SESSION_SECRET` is a random 32+ byte value and is not committed.
- [ ] `NEXT_PUBLIC_APP_URL` is the exact HTTPS origin users visit.
- [ ] The production callback URI is approved by a Belfry admin.
- [ ] `NEXT_PUBLIC_BELFRY_DEMO_MODE=false` unless demo access is intentional.
- [ ] You are comfortable with the session-cookie trade-offs above, or have moved sessions to an encrypted server-side store.
- [ ] Your reverse proxy forwards the public `Host`/`X-Forwarded-*` headers correctly.

---

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Landing shows `app_not_approved` or the Belfry page says the request is pending | The app URI is not approved yet. Sign in once as a member to create the 8550 request, then have an admin approve it at `https://belfry.<domain>/apps`. |
| `/?error=missing_transaction` | The `belfry_oauth_tx` cookie is missing or older than 10 minutes. Start sign-in again from the same origin (`localhost` vs `127.0.0.1` matters) and keep cookies enabled. |
| `/?error=invalid_state` | The callback state did not match the transaction cookie. Start again; do not reuse old callback URLs. |
| `/?error=config_error` | `NEXT_PUBLIC_APP_URL` is malformed, or in production `SESSION_SECRET` is missing/placeholder/too short. Fix `.env.local` and restart. |
| **Try Demo Session** button does not appear | `NEXT_PUBLIC_BELFRY_DEMO_MODE` is not `true`. Restart `next dev` (or rebuild) after changing it. |
| Demo session suddenly returns 401 | Demo mode was turned off; existing demo cookies are no longer accepted. |
| Real sign-in dashboard shows no passes | Expected without account enrichment. The token response carries identity and the bunker URL only; `/api/v1/me` requires NIP-98/NIP-46. Use the demo session to preview pass and export data. |
| Cookies are not stored over plain HTTP in production | `Secure` cookies follow `NEXT_PUBLIC_APP_URL`. Use HTTPS for any non-localhost origin. |
