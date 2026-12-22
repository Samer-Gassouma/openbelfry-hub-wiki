import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET as callbackGet } from "@/app/api/auth/callback/route";
import { POST as demoPost } from "@/app/api/auth/demo/route";
import { GET as loginGet } from "@/app/api/auth/login/route";
import { GET as logoutGet, POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as exportGet } from "@/app/api/belfry/export/route";
import { GET as meGet } from "@/app/api/belfry/me/route";
import {
  fallbackBelfryDiscovery,
  generateCodeChallenge,
} from "@/lib/belfry-auth";
import { createDemoSession, DEMO_NPUB, DEMO_PUBKEY } from "@/lib/demo-data";
import {
  OAUTH_TX_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  sealOAuthTransaction,
  sealSession,
  unsealOAuthTransaction,
  unsealSession,
} from "@/lib/session";

const SECRET = "route-test-secret-0123456789abcdef0123456789abcdef";
const BASE = "http://localhost:3000";
const DOMAIN = "valleyofthecommons.com";
const LIVE_PUBKEY = "b".repeat(64);
const LIVE_NPUB = `npub1${"z".repeat(58)}`;
const LIVE_BUNKER = `bunker://${"c".repeat(64)}?relay=wss%3A%2F%2Fbunker.test&secret=live-secret-value`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRequest(
  path: string,
  options: { method?: string; cookieHeader?: string } = {},
): NextRequest {
  const headers = new Headers();
  if (options.cookieHeader) headers.set("cookie", options.cookieHeader);
  return new NextRequest(new URL(path, BASE), {
    method: options.method ?? "GET",
    headers,
  });
}

async function getDemoCookie(): Promise<string> {
  const response = await demoPost();
  expect(response.status).toBe(200);
  const value = response.cookies.get(SESSION_COOKIE_NAME)?.value ?? "";
  expect(value.length).toBeGreaterThan(0);
  return value;
}

function sessionCookieHeader(token: string): string {
  return `${SESSION_COOKIE_NAME}=${token}`;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DOMAIN", DOMAIN);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", BASE);
  vi.stubEnv("BELFRY_CLIENT_ID", "openbelfry-nextjs-starter");
  vi.stubEnv("BELFRY_API_URL", "");
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");
});

describe("POST /api/auth/demo", () => {
  it("creates a signed HttpOnly demo session when demo mode is enabled", async () => {
    const response = await demoPost();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({
      ok: true,
      mode: "demo",
      user: { pubkey: DEMO_PUBKEY, npub: DEMO_NPUB, member: true, steward: false },
      discovery: { domain: DOMAIN },
    });

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/belfry_session=v1\./);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=lax/i);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).not.toMatch(/Secure/i);

    const token = response.cookies.get(SESSION_COOKIE_NAME)?.value ?? "";
    const session = unsealSession(token);
    expect(session).toMatchObject({
      mode: "demo",
      pubkey: DEMO_PUBKEY,
      nip05: `avery@${DOMAIN}`,
      member: true,
    });
    expect(session?.passes).toHaveLength(2);
    expect(session?.exp && session.exp - session.iat).toBe(SESSION_TTL_SECONDS);
  });

  it("returns 403 and sets no cookie when demo mode is disabled", async () => {
    vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "false");

    const response = await demoPost();
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body).toMatchObject({ error: "demo_disabled" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
  });
});

describe("GET /api/belfry/me", () => {
  it("returns 401 without a session", async () => {
    const response = await meGet(makeRequest("/api/belfry/me"));
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({ error: "unauthenticated" });
  });

  it("returns 401 for a tampered session cookie", async () => {
    const token = await getDemoCookie();
    const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    const response = await meGet(
      makeRequest("/api/belfry/me", { cookieHeader: sessionCookieHeader(tampered) }),
    );
    expect(response.status).toBe(401);
  });

  it("returns the signed-in user, passes, profile, and discovery metadata", async () => {
    const token = await getDemoCookie();
    const response = await meGet(
      makeRequest("/api/belfry/me", { cookieHeader: sessionCookieHeader(token) }),
    );
    const body = await response.json();
    const serialized = JSON.stringify(body);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({
      authenticated: true,
      mode: "demo",
      user: {
        pubkey: DEMO_PUBKEY,
        npub: DEMO_NPUB,
        nip05: `avery@${DOMAIN}`,
        member: true,
        steward: false,
        email: "avery@example.org",
        authMode: "demo",
      },
      profile: { displayName: "Avery Linden" },
      passCount: 2,
      hasBunkerConnection: true,
      activePass: { id: 2041, state: "active", tier: "Steward Circle" },
      discovery: {
        name: "Valley of the Commons",
        domain: DOMAIN,
        api: { base: `https://belfry.${DOMAIN}/api/v1` },
        sign_in: {
          connect: {
            authorize: `https://belfry.${DOMAIN}/connect/authorize`,
            token: `https://belfry.${DOMAIN}/connect/token`,
            logout: `https://belfry.${DOMAIN}/connect/logout`,
          },
        },
      },
    });
    expect(body.passes).toHaveLength(2);
    expect(body.session.expiresAt - body.session.issuedAt).toBe(SESSION_TTL_SECONDS);

    // The bunker credential stays out of the JSON API response.
    expect(serialized).not.toContain("bunker://");
    expect(serialized).not.toContain("demo-only-not-a-real-credential");
    expect(body).not.toHaveProperty("bunkerUrl");
  });

  it("rejects demo cookies once demo mode is turned off", async () => {
    const token = await getDemoCookie();
    vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "false");

    const me = await meGet(
      makeRequest("/api/belfry/me", { cookieHeader: sessionCookieHeader(token) }),
    );
    const exported = await exportGet(
      makeRequest("/api/belfry/export?format=csv&dataset=passes", {
        cookieHeader: sessionCookieHeader(token),
      }),
    );

    expect(me.status).toBe(401);
    expect(exported.status).toBe(401);
  });
});

describe("GET /api/belfry/export", () => {
  it("returns 401 without a session", async () => {
    for (const format of ["csv", "json"]) {
      const response = await exportGet(
        makeRequest(`/api/belfry/export?format=${format}&dataset=all`),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toMatchObject({ error: "unauthenticated" });
    }
  });

  it("downloads RFC 4180 CSV for passes with attachment headers", async () => {
    const token = await getDemoCookie();
    const response = await exportGet(
      makeRequest("/api/belfry/export?format=csv&dataset=passes", {
        cookieHeader: sessionCookieHeader(token),
      }),
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="belfry-passes-\d{8}T\d{6}Z\.csv"$/,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(body).toBe(
      "id,state,tier,date_start,date_end,payment,tokens\r\n" +
        "2041,active,Steward Circle,2026-01-01,2026-12-31,paid,240\r\n" +
        "1187,expired,Community,2025-01-01,2025-12-31,paid,0\r\n",
    );
    expect(body).not.toContain("bunker");
  });

  it("downloads pretty JSON for a selected dataset and field list", async () => {
    const token = await getDemoCookie();
    const response = await exportGet(
      makeRequest(
        "/api/belfry/export?format=json&dataset=all&fields=pubkey,npub,pass_id,pass_state,pass_active",
        { cookieHeader: sessionCookieHeader(token) },
      ),
    );
    const text = await response.text();
    const rows = JSON.parse(text) as Array<Record<string, unknown>>;

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="belfry-all-\d{8}T\d{6}Z\.json"$/,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(text.endsWith("\n")).toBe(true);
    expect(text).toContain('\n  {\n    "pubkey"');
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0] as object)).toEqual([
      "pubkey",
      "npub",
      "pass_id",
      "pass_state",
      "pass_active",
    ]);
    expect(rows[0]).toEqual({
      pubkey: DEMO_PUBKEY,
      npub: DEMO_NPUB,
      pass_id: 2041,
      pass_state: "active",
      pass_active: true,
    });
    expect(rows[1]).toMatchObject({ pass_id: 1187, pass_state: "expired", pass_active: false });
    expect(text).not.toContain("bunker");
    expect(text).not.toContain("live-secret");
  });

  it("defaults to CSV with the all dataset and every column", async () => {
    const token = await getDemoCookie();
    const response = await exportGet(
      makeRequest("/api/belfry/export", { cookieHeader: sessionCookieHeader(token) }),
    );
    const body = await response.text();
    const header = body.split("\r\n")[0];

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/"belfry-all-.*\.csv"$/);
    expect(header).toBe(
      "pubkey,npub,nip05,email,auth_mode,member,steward,name,display_name,about,picture,website,pass_count,pass_id,pass_state,pass_tier,pass_date_start,pass_date_end,pass_payment,pass_tokens,pass_active",
    );
    expect(body.trimEnd().split("\r\n")).toHaveLength(3);
  });

  it("ignores unknown fields when at least one valid field remains", async () => {
    const token = await getDemoCookie();
    const response = await exportGet(
      makeRequest("/api/belfry/export?format=csv&dataset=profile&fields=not_real,npub,member", {
        cookieHeader: sessionCookieHeader(token),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(`npub,member\r\n${DEMO_NPUB},true\r\n`);
  });

  it("rejects invalid format, dataset, and field selections", async () => {
    const token = await getDemoCookie();
    const cookieHeader = sessionCookieHeader(token);

    const badFormat = await exportGet(
      makeRequest("/api/belfry/export?format=xml&dataset=all", { cookieHeader }),
    );
    expect(badFormat.status).toBe(400);
    expect(badFormat.headers.get("cache-control")).toBe("no-store");
    expect(await badFormat.json()).toMatchObject({ error: "invalid_format" });

    const badDataset = await exportGet(
      makeRequest("/api/belfry/export?format=csv&dataset=members", { cookieHeader }),
    );
    expect(badDataset.status).toBe(400);
    expect(await badDataset.json()).toMatchObject({ error: "invalid_dataset" });

    const badFields = await exportGet(
      makeRequest("/api/belfry/export?format=csv&dataset=passes&fields=bogus,nope", {
        cookieHeader,
      }),
    );
    expect(badFields.status).toBe(400);
    expect(await badFields.json()).toMatchObject({ error: "invalid_fields" });

    const emptyFields = await exportGet(
      makeRequest("/api/belfry/export?format=csv&dataset=passes&fields=", { cookieHeader }),
    );
    expect(emptyFields.status).toBe(400);
    expect(await emptyFields.json()).toMatchObject({ error: "invalid_fields" });
  });
});

describe("GET /api/auth/login and GET /api/auth/callback", () => {
  it("runs discovery, PKCE authorize redirect, code exchange, and session creation end to end", async () => {
    const tokenBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `https://${DOMAIN}/.well-known/belfry.json`) {
        return jsonResponse({
          ...fallbackBelfryDiscovery(DOMAIN),
          name: "Test Commons",
          relays: { community: "wss://relay.test" },
        });
      }
      if (url === `https://belfry.${DOMAIN}/connect/token`) {
        tokenBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return jsonResponse({
          bunker_url: LIVE_BUNKER,
          token_type: "bunker",
          pubkey: LIVE_PUBKEY,
          npub: LIVE_NPUB,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const login = await loginGet(makeRequest("/api/auth/login"));
    expect(login.status).toBe(302);
    expect(login.headers.get("cache-control")).toBe("no-store");

    const authorize = new URL(login.headers.get("location") ?? "");
    expect(`${authorize.origin}${authorize.pathname}`).toBe(
      `https://belfry.${DOMAIN}/connect/authorize`,
    );
    expect(authorize.searchParams.get("client_id")).toBe("openbelfry-nextjs-starter");
    expect(authorize.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/callback`);
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    const state = authorize.searchParams.get("state") ?? "";
    const challenge = authorize.searchParams.get("code_challenge") ?? "";
    expect(state.length).toBeGreaterThan(20);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const txCookie = login.cookies.get(OAUTH_TX_COOKIE_NAME)?.value ?? "";
    const tx = unsealOAuthTransaction(txCookie);
    expect(tx).not.toBeNull();
    expect(tx?.state).toBe(state);
    expect(tx?.redirectUri).toBe(`${BASE}/api/auth/callback`);
    expect(tx?.domain).toBe(DOMAIN);
    expect(generateCodeChallenge(tx?.codeVerifier ?? "")).toBe(challenge);
    expect(login.headers.get("set-cookie")).toMatch(/HttpOnly/i);

    const callback = await callbackGet(
      makeRequest(`/api/auth/callback?code=live-code-123&state=${encodeURIComponent(state)}`, {
        cookieHeader: `${OAUTH_TX_COOKIE_NAME}=${txCookie}`,
      }),
    );

    expect(callback.status).toBe(303);
    expect(callback.headers.get("location")).toBe(`${BASE}/dashboard`);
    expect(callback.headers.get("cache-control")).toBe("no-store");
    expect(tokenBodies).toHaveLength(1);
    expect(tokenBodies[0]).toEqual({
      grant_type: "authorization_code",
      code: "live-code-123",
      client_id: "openbelfry-nextjs-starter",
      redirect_uri: `${BASE}/api/auth/callback`,
      code_verifier: tx?.codeVerifier,
    });
    expect(callback.cookies.get(OAUTH_TX_COOKIE_NAME)?.value ?? "").toBe("");

    const sessionToken = callback.cookies.get(SESSION_COOKIE_NAME)?.value ?? "";
    const session = unsealSession(sessionToken);
    expect(session).toMatchObject({
      mode: "belfry",
      pubkey: LIVE_PUBKEY,
      npub: LIVE_NPUB,
      bunkerUrl: LIVE_BUNKER,
      nip05: null,
      member: false,
      steward: false,
      email: null,
      passes: [],
      profile: {},
    });
    expect(session?.discovery.name).toBe("Test Commons");
    expect(session?.discovery.sign_in?.connect?.token).toBe(
      `https://belfry.${DOMAIN}/connect/token`,
    );
    expect(session?.discovery.relays?.community).toBe("wss://relay.test");
    // Discovery is compacted before it enters the cookie.
    expect(session?.discovery).not.toHaveProperty("admins");
  });

  it("rejects a callback whose state does not match the transaction cookie", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    const login = await loginGet(makeRequest("/api/auth/login"));
    const txCookie = login.cookies.get(OAUTH_TX_COOKIE_NAME)?.value ?? "";

    const callback = await callbackGet(
      makeRequest("/api/auth/callback?code=abc&state=wrong-state", {
        cookieHeader: `${OAUTH_TX_COOKIE_NAME}=${txCookie}`,
      }),
    );

    expect(callback.status).toBe(303);
    expect(callback.headers.get("location")).toBe(`${BASE}/?error=invalid_state`);
    expect(callback.cookies.get(OAUTH_TX_COOKIE_NAME)?.value ?? "").toBe("");
    expect(callback.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
  });

  it("redirects with missing_transaction when the transaction cookie is absent or expired", async () => {
    const missing = await callbackGet(makeRequest("/api/auth/callback?code=abc&state=xyz"));
    expect(missing.status).toBe(303);
    expect(missing.headers.get("location")).toBe(`${BASE}/?error=missing_transaction`);

    const expiredTx = sealOAuthTransaction(
      {
        state: "old-state",
        codeVerifier: "v".repeat(43),
        redirectUri: `${BASE}/api/auth/callback`,
        domain: DOMAIN,
      },
      { now: Math.floor(Date.now() / 1000) - 3_600 },
    );
    const expired = await callbackGet(
      makeRequest("/api/auth/callback?code=abc&state=old-state", {
        cookieHeader: `${OAUTH_TX_COOKIE_NAME}=${expiredTx}`,
      }),
    );
    expect(expired.status).toBe(303);
    expect(expired.headers.get("location")).toBe(`${BASE}/?error=missing_transaction`);
  });

  it("passes through errors returned by Belfry and clears the transaction", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    const login = await loginGet(makeRequest("/api/auth/login"));
    const txCookie = login.cookies.get(OAUTH_TX_COOKIE_NAME)?.value ?? "";

    const callback = await callbackGet(
      makeRequest("/api/auth/callback?error=login_required&state=whatever", {
        cookieHeader: `${OAUTH_TX_COOKIE_NAME}=${txCookie}`,
      }),
    );

    expect(callback.status).toBe(303);
    expect(callback.headers.get("location")).toBe(`${BASE}/?error=login_required`);
    expect(callback.cookies.get(OAUTH_TX_COOKIE_NAME)?.value ?? "").toBe("");
    expect(callback.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
  });

  it("maps token exchange errors to a safe error code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/.well-known/belfry.json")) {
          return jsonResponse(fallbackBelfryDiscovery(DOMAIN));
        }
        if (url.endsWith("/connect/token")) {
          return jsonResponse({ error: "app_not_approved" }, 403);
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const login = await loginGet(makeRequest("/api/auth/login"));
    const state = new URL(login.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const txCookie = login.cookies.get(OAUTH_TX_COOKIE_NAME)?.value ?? "";

    const callback = await callbackGet(
      makeRequest(`/api/auth/callback?code=code&state=${encodeURIComponent(state)}`, {
        cookieHeader: `${OAUTH_TX_COOKIE_NAME}=${txCookie}`,
      }),
    );

    expect(callback.status).toBe(303);
    expect(callback.headers.get("location")).toBe(`${BASE}/?error=app_not_approved`);
    expect(callback.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(callback.cookies.get(OAUTH_TX_COOKIE_NAME)?.value ?? "").toBe("");
  });
});

describe("POST and GET /api/auth/logout", () => {
  it("POST clears the session and returns the Belfry logout URL", async () => {
    const token = await getDemoCookie();
    const response = await logoutPost(
      makeRequest("/api/auth/logout", {
        method: "POST",
        cookieHeader: sessionCookieHeader(token),
      }),
    );
    const body = await response.json();
    const setCookie = response.headers.get("set-cookie") ?? "";

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      ok: true,
      logoutUrl: `https://belfry.${DOMAIN}/connect/logout?return_to=${encodeURIComponent(BASE)}`,
    });
    expect(response.cookies.get(SESSION_COOKIE_NAME)?.value ?? "").toBe("");
    expect(setCookie).toMatch(/Max-Age=0/i);
  });

  it("GET clears cookies and redirects home by default", async () => {
    const token = await getDemoCookie();
    const response = await logoutGet(
      makeRequest("/api/auth/logout", {
        cookieHeader: sessionCookieHeader(token),
      }),
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${BASE}/?signed_out=1`);
    expect(response.cookies.get(SESSION_COOKIE_NAME)?.value ?? "").toBe("");
  });

  it("GET ?redirect=belfry clears cookies and redirects to Belfry /connect/logout", async () => {
    const token = await getDemoCookie();
    const response = await logoutGet(
      makeRequest("/api/auth/logout?redirect=belfry", {
        cookieHeader: sessionCookieHeader(token),
      }),
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://belfry.${DOMAIN}/connect/logout?return_to=${encodeURIComponent(BASE)}`,
    );
    expect(response.cookies.get(SESSION_COOKIE_NAME)?.value ?? "").toBe("");
  });

  it("works without a session by falling back to configured discovery defaults", async () => {
    const response = await logoutPost(makeRequest("/api/auth/logout", { method: "POST" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      logoutUrl: `https://belfry.${DOMAIN}/connect/logout?return_to=${encodeURIComponent(BASE)}`,
    });
  });

  it("issues Secure cookies when the app URL is HTTPS", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://starter.example.org");
    vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");

    const response = await demoPost();
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(response.status).toBe(200);
    expect(setCookie).toMatch(/Secure/i);
    expect(setCookie).toMatch(/HttpOnly/i);
  });
});

describe("route session staleness", () => {
  it("rejects expired session cookies on the API routes", async () => {
    const issuedAt = Math.floor(Date.now() / 1000) - SESSION_TTL_SECONDS - 60;
    const expiredToken = sealSession(createDemoSession(DOMAIN), {
      now: issuedAt,
      ttlSeconds: 60,
    });

    const me = await meGet(
      makeRequest("/api/belfry/me", { cookieHeader: sessionCookieHeader(expiredToken) }),
    );
    const exported = await exportGet(
      makeRequest("/api/belfry/export?format=json&dataset=profile", {
        cookieHeader: sessionCookieHeader(expiredToken),
      }),
    );

    expect(me.status).toBe(401);
    expect(exported.status).toBe(401);
  });
});
