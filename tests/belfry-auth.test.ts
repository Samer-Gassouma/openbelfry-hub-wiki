import { describe, expect, it, vi } from "vitest";

import {
  BelfryAuthError,
  buildAuthorizeUrl,
  buildLogoutUrl,
  compactDiscovery,
  discoverBelfry,
  exchangeAuthorizationCode,
  fallbackBelfryDiscovery,
  generateCodeChallenge,
  generateCodeVerifier,
  generateState,
  normalizeDomain,
  resolveBelfryEndpoints,
  resolveNip05,
  type FetchLike,
} from "@/lib/belfry-auth";

const DOMAIN = "valleyofthecommons.com";
const PUBKEY = "a".repeat(64);
const NPUB = "npub1" + "q".repeat(58);
const CALLBACK = "http://localhost:3000/api/auth/callback";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("PKCE helpers", () => {
  it("computes the S256 challenge for the RFC 7636 test vector", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(generateCodeChallenge(verifier)).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("generates high-entropy verifiers that satisfy Belfry's length check", () => {
    const verifiers = new Set<string>();
    for (let index = 0; index < 50; index += 1) {
      const verifier = generateCodeVerifier();
      expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(verifier.length).toBeGreaterThanOrEqual(43);
      verifiers.add(verifier);
    }
    expect(verifiers.size).toBe(50);
    expect(generateCodeChallenge([...verifiers][0] as string)).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );
  });

  it("generates unique base64url state values", () => {
    const states = new Set<string>();
    for (let index = 0; index < 20; index += 1) {
      const state = generateState();
      expect(state).toMatch(/^[A-Za-z0-9_-]{32}$/);
      states.add(state);
    }
    expect(states.size).toBe(20);
  });
});

describe("discovery", () => {
  it("normalizes domains from common inputs", () => {
    expect(normalizeDomain("valleyofthecommons.com")).toBe(DOMAIN);
    expect(normalizeDomain("https://ValleyOfTheCommons.com/")).toBe(DOMAIN);
    expect(normalizeDomain("http://localhost:8100/foo")).toBe("localhost:8100");
    expect(() => normalizeDomain("")).toThrow(/Invalid Belfry domain/);
    expect(() => normalizeDomain("https://user:pass@example.com")).toThrow();
  });

  it("falls back to the protocol defaults when discovery is unreachable", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => {
      throw new Error("offline");
    });

    const discovery = await discoverBelfry(DOMAIN, { fetchImpl });
    const endpoints = resolveBelfryEndpoints(discovery);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      `https://${DOMAIN}/.well-known/belfry.json`,
    );
    expect(endpoints).toEqual({
      authorize: `https://belfry.${DOMAIN}/connect/authorize`,
      token: `https://belfry.${DOMAIN}/connect/token`,
      logout: `https://belfry.${DOMAIN}/connect/logout`,
      apiBase: `https://belfry.${DOMAIN}/api/v1`,
      me: `https://belfry.${DOMAIN}/api/v1/me`,
    });
    expect(discovery.sign_in?.connect).toEqual({
      authorize: `https://belfry.${DOMAIN}/connect/authorize`,
      token: `https://belfry.${DOMAIN}/connect/token`,
      logout: `https://belfry.${DOMAIN}/connect/logout`,
    });
  });

  it("falls back on HTTP errors and invalid JSON", async () => {
    const serverError = vi.fn<FetchLike>(async () => new Response("nope", { status: 503 }));
    const badJson = vi.fn<FetchLike>(async () => new Response("<html>", { status: 200 }));
    const notObject = vi.fn<FetchLike>(async () => jsonResponse(["unexpected"]));

    for (const fetchImpl of [serverError, badJson, notObject]) {
      const discovery = await discoverBelfry(DOMAIN, { fetchImpl });
      expect(resolveBelfryEndpoints(discovery).authorize).toBe(
        `https://belfry.${DOMAIN}/connect/authorize`,
      );
      expect(discovery.name).toBe(DOMAIN);
    }
  });

  it("merges a live discovery document over the defaults", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({
        name: "Test Commons",
        domain: DOMAIN,
        nip05_domain: "commons.test",
        api: { base: "https://api.commons.test/v1" },
        relays: {
          community: "wss://relay.commons.test",
          signer: ["wss://bunker.commons.test"],
        },
        sign_in: {
          login: "https://belfry.commons.test/me/login",
          connect: {
            authorize: "https://auth.commons.test/connect/authorize",
          },
        },
      }),
    );

    const discovery = await discoverBelfry(DOMAIN, { fetchImpl });
    const endpoints = resolveBelfryEndpoints(discovery);

    expect(discovery.name).toBe("Test Commons");
    expect(discovery.nip05_domain).toBe("commons.test");
    expect(endpoints.authorize).toBe("https://auth.commons.test/connect/authorize");
    expect(endpoints.token).toBe(`https://belfry.${DOMAIN}/connect/token`);
    expect(endpoints.logout).toBe(`https://belfry.${DOMAIN}/connect/logout`);
    expect(endpoints.apiBase).toBe("https://api.commons.test/v1");
    expect(endpoints.me).toBe("https://api.commons.test/v1/me");
    expect(discovery.relays?.community).toBe("wss://relay.commons.test");
    expect(discovery.relays?.signer).toEqual(["wss://bunker.commons.test"]);
  });

  it("compacts discovery for the session cookie and keeps API overrides", () => {
    const discovery = {
      ...fallbackBelfryDiscovery(DOMAIN),
      name: "Test Commons",
      admins: ["x".repeat(64)],
      persona: "drop me",
      relays: {
        community: "wss://relay.commons.test",
        groups: "wss://groups.commons.test",
        signer: ["wss://bunker.commons.test"],
      },
    };

    const compact = compactDiscovery(discovery, {
      apiBaseOverride: "https://override.test/api/v1",
    });

    expect(compact.name).toBe("Test Commons");
    expect(compact).not.toHaveProperty("admins");
    expect(compact).not.toHaveProperty("persona");
    expect(resolveBelfryEndpoints(compact)).toEqual({
      authorize: `https://belfry.${DOMAIN}/connect/authorize`,
      token: `https://belfry.${DOMAIN}/connect/token`,
      logout: `https://belfry.${DOMAIN}/connect/logout`,
      apiBase: "https://override.test/api/v1",
      me: "https://override.test/api/v1/me",
    });
    expect(compact.relays?.community).toBe("wss://relay.commons.test");
    expect(compact.relays?.signer).toEqual(["wss://bunker.commons.test"]);
  });
});

describe("buildAuthorizeUrl", () => {
  it("builds the OAuth 2.0 authorization code + PKCE S256 URL", () => {
    const discovery = fallbackBelfryDiscovery(DOMAIN);
    const challenge = generateCodeChallenge("test-verifier");
    const authorizeUrl = new URL(
      buildAuthorizeUrl(discovery, {
        clientId: "openbelfry-nextjs-starter",
        redirectUri: CALLBACK,
        state: "state-123",
        codeChallenge: challenge,
      }),
    );

    expect(`${authorizeUrl.origin}${authorizeUrl.pathname}`).toBe(
      `https://belfry.${DOMAIN}/connect/authorize`,
    );
    expect(authorizeUrl.searchParams.get("client_id")).toBe("openbelfry-nextjs-starter");
    expect(authorizeUrl.searchParams.get("redirect_uri")).toBe(CALLBACK);
    expect(authorizeUrl.searchParams.get("state")).toBe("state-123");
    expect(authorizeUrl.searchParams.get("code_challenge")).toBe(challenge);
    expect(authorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizeUrl.searchParams.has("client_secret")).toBe(false);
    expect([...authorizeUrl.searchParams.keys()]).toEqual([
      "client_id",
      "redirect_uri",
      "state",
      "code_challenge",
      "code_challenge_method",
    ]);
  });

  it("uses the authorize endpoint from discovery and supports prompt/extra params", () => {
    const discovery = fallbackBelfryDiscovery(DOMAIN);
    discovery.sign_in = {
      connect: {
        authorize: "https://auth.commons.test/connect/authorize",
        token: "https://auth.commons.test/connect/token",
        logout: "https://auth.commons.test/connect/logout",
      },
    };

    const url = new URL(
      buildAuthorizeUrl(discovery, {
        clientId: "app",
        redirectUri: "https://app.example/api/auth/callback",
        state: "s",
        codeChallenge: "c".repeat(43),
        prompt: "none",
        extraParams: { scope: "openid", state: "ignored" },
      }),
    );

    expect(url.origin).toBe("https://auth.commons.test");
    expect(url.searchParams.get("prompt")).toBe("none");
    expect(url.searchParams.get("scope")).toBe("openid");
    expect(url.searchParams.get("state")).toBe("s");
  });

  it("rejects non-S256 challenge methods", () => {
    const discovery = fallbackBelfryDiscovery(DOMAIN);
    expect(() =>
      buildAuthorizeUrl(discovery, {
        clientId: "app",
        redirectUri: CALLBACK,
        state: "s",
        codeChallenge: "c".repeat(43),
        codeChallengeMethod: "plain" as "S256",
      }),
    ).toThrow(/S256/);
  });
});

describe("exchangeAuthorizationCode", () => {
  it("posts the JSON token request and returns the bunker connection", async () => {
    const discovery = fallbackBelfryDiscovery(DOMAIN);
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({
        bunker_url: "bunker://signer?relay=wss%3A%2F%2Fbunker.example&secret=s",
        token_type: "bunker",
        pubkey: PUBKEY,
        npub: NPUB,
      }),
    );

    const result = await exchangeAuthorizationCode(
      discovery,
      {
        code: "code-123",
        clientId: "openbelfry-nextjs-starter",
        redirectUri: CALLBACK,
        codeVerifier: "verifier-456",
      },
      { fetchImpl },
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`https://belfry.${DOMAIN}/connect/token`);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      grant_type: "authorization_code",
      code: "code-123",
      client_id: "openbelfry-nextjs-starter",
      redirect_uri: CALLBACK,
      code_verifier: "verifier-456",
    });
    expect(result).toEqual({
      bunker_url: "bunker://signer?relay=wss%3A%2F%2Fbunker.example&secret=s",
      token_type: "bunker",
      pubkey: PUBKEY,
      npub: NPUB,
    });
  });

  it("uses the token endpoint from discovery", async () => {
    const discovery = fallbackBelfryDiscovery(DOMAIN);
    discovery.sign_in = {
      connect: {
        authorize: "https://auth.example/connect/authorize",
        token: "https://auth.example/connect/token",
        logout: "https://auth.example/connect/logout",
      },
    };
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({
        bunker_url: "bunker://signer",
        token_type: "bunker",
        pubkey: PUBKEY,
        npub: NPUB,
      }),
    );

    await exchangeAuthorizationCode(
      discovery,
      { code: "c", clientId: "app", redirectUri: CALLBACK, codeVerifier: "v" },
      { fetchImpl },
    );

    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://auth.example/connect/token");
  });

  it("raises a typed error with Belfry's error code", async () => {
    const discovery = fallbackBelfryDiscovery(DOMAIN);
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({ error: "app_not_approved" }, 403),
    );

    const error = await exchangeAuthorizationCode(
      discovery,
      { code: "c", clientId: "app", redirectUri: CALLBACK, codeVerifier: "v" },
      { fetchImpl },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BelfryAuthError);
    expect(error).toMatchObject({
      name: "BelfryAuthError",
      code: "app_not_approved",
      status: 403,
    });
  });

  it("rejects malformed success payloads and network failures", async () => {
    const discovery = fallbackBelfryDiscovery(DOMAIN);
    const invalid = vi.fn<FetchLike>(async () =>
      jsonResponse({ token_type: "bearer", pubkey: "nope" }),
    );
    const offline = vi.fn<FetchLike>(async () => {
      throw new TypeError("fetch failed");
    });

    await expect(
      exchangeAuthorizationCode(
        discovery,
        { code: "c", clientId: "app", redirectUri: CALLBACK, codeVerifier: "v" },
        { fetchImpl: invalid },
      ),
    ).rejects.toMatchObject({ code: "invalid_response" });

    await expect(
      exchangeAuthorizationCode(
        discovery,
        { code: "c", clientId: "app", redirectUri: CALLBACK, codeVerifier: "v" },
        { fetchImpl: offline },
      ),
    ).rejects.toMatchObject({ code: "network_error" });
  });
});

describe("logout and NIP-05", () => {
  it("builds the Belfry logout URL with return_to", () => {
    const discovery = fallbackBelfryDiscovery(DOMAIN);
    expect(buildLogoutUrl(discovery, "http://localhost:3000")).toBe(
      `https://belfry.${DOMAIN}/connect/logout?return_to=http%3A%2F%2Flocalhost%3A3000`,
    );
    expect(buildLogoutUrl(discovery)).toBe(
      `https://belfry.${DOMAIN}/connect/logout`,
    );
  });

  it("resolves a NIP-05 identifier to a hex pubkey", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({ names: { avery: PUBKEY }, relays: {} }),
    );

    const pubkey = await resolveNip05("avery@valleyofthecommons.com", { fetchImpl });

    expect(pubkey).toBe(PUBKEY);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://valleyofthecommons.com/.well-known/nostr.json?name=avery",
    );
  });

  it("returns null for unknown, mismatched, malformed, or unreachable identifiers", async () => {
    const unknown = vi.fn<FetchLike>(async () =>
      jsonResponse({ names: { someone: PUBKEY } }),
    );
    const mismatched = vi.fn<FetchLike>(async () =>
      jsonResponse({ names: { avery: PUBKEY } }),
    );
    const offline = vi.fn<FetchLike>(async () => {
      throw new Error("offline");
    });

    expect(await resolveNip05("avery@valleyofthecommons.com", { fetchImpl: unknown })).toBeNull();
    expect(
      await resolveNip05("avery@valleyofthecommons.com", {
        fetchImpl: mismatched,
        expectedPubkey: "b".repeat(64),
      }),
    ).toBeNull();
    expect(await resolveNip05("not-an-identifier", { fetchImpl: unknown })).toBeNull();
    expect(await resolveNip05("avery@valleyofthecommons.com", { fetchImpl: offline })).toBeNull();
  });
});
