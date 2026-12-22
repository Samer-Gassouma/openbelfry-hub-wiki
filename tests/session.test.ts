import { beforeEach, describe, expect, it, vi } from "vitest";

import { fallbackBelfryDiscovery } from "@/lib/belfry-auth";
import { createDemoSession } from "@/lib/demo-data";
import {
  OAUTH_TX_COOKIE_NAME,
  OAUTH_TX_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  clearCookieOptions,
  oauthTransactionCookieOptions,
  readOAuthTransactionFromCookies,
  readSessionFromCookies,
  safeEqualString,
  sealOAuthTransaction,
  sealSession,
  sessionCookieOptions,
  unsealOAuthTransaction,
  unsealSession,
} from "@/lib/session";
import type { NewBelfrySession, NewOAuthTransaction } from "@/lib/types";

const SECRET = "test-secret-0123456789abcdef0123456789abcdef";
const OTHER_SECRET = "other-secret-fedcba9876543210fedcba9876543210";

function demoInput(): NewBelfrySession {
  return createDemoSession("valleyofthecommons.com");
}

function transactionInput(): NewOAuthTransaction {
  return {
    state: "state-abc",
    codeVerifier: "verifier-".padEnd(43, "x"),
    redirectUri: "http://localhost:3000/api/auth/callback",
    domain: "valleyofthecommons.com",
  };
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
});

describe("session tokens", () => {
  it("seals and unseals a session round-trip with v1.iat.exp", () => {
    const token = sealSession(demoInput(), { now: 1_000 });
    const parts = token.split(".");

    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe("v1");
    expect(parts[1]).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(parts[2]).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const session = unsealSession(token, { now: 1_000 });
    expect(session).not.toBeNull();
    expect(session).toMatchObject({
      v: 1,
      mode: "demo",
      pubkey: demoInput().pubkey,
      npub: demoInput().npub,
      nip05: demoInput().nip05,
      member: true,
      iat: 1_000,
      exp: 1_000 + SESSION_TTL_SECONDS,
    });
    expect(session?.passes).toHaveLength(2);
    expect(session?.profile.displayName).toBe("Avery Linden");
    expect(session?.discovery.domain).toBe("valleyofthecommons.com");
  });

  it("supports custom TTLs and rejects tokens at or after expiry", () => {
    const token = sealSession(demoInput(), { now: 5_000, ttlSeconds: 60 });

    expect(unsealSession(token, { now: 5_000 })).not.toBeNull();
    expect(unsealSession(token, { now: 5_059 })).not.toBeNull();
    expect(unsealSession(token, { now: 5_060 })).toBeNull();
    expect(unsealSession(token, { now: 9_999 })).toBeNull();
  });

  it("rejects tokens issued too far in the future", () => {
    const token = sealSession(demoInput(), { now: 10_000 });
    expect(unsealSession(token, { now: 9_000 })).toBeNull();
  });

  it("detects payload tampering", () => {
    const token = sealSession(demoInput(), { now: 1_000 });
    const [version, payload, signature] = token.split(".") as [string, string, string];
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    decoded.member = false;
    decoded.exp = 4_000_000_000;
    const forgedPayload = Buffer.from(JSON.stringify(decoded), "utf8").toString("base64url");

    expect(unsealSession(`${version}.${forgedPayload}.${signature}`, { now: 1_000 })).toBeNull();
  });

  it("detects signature tampering, truncation, and malformed tokens", () => {
    const token = sealSession(demoInput(), { now: 1_000 });
    const [version, payload, signature] = token.split(".") as [string, string, string];
    const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;

    expect(unsealSession(`${version}.${payload}.${flipped}`, { now: 1_000 })).toBeNull();
    expect(unsealSession(`${version}.${payload}`, { now: 1_000 })).toBeNull();
    expect(unsealSession(`${version}.${payload}.${signature}.extra`, { now: 1_000 })).toBeNull();
    expect(unsealSession(`v2.${payload}.${signature}`, { now: 1_000 })).toBeNull();
    expect(unsealSession("not-a-token", { now: 1_000 })).toBeNull();
    expect(unsealSession("", { now: 1_000 })).toBeNull();
    expect(unsealSession(undefined, { now: 1_000 })).toBeNull();
    expect(unsealSession(null, { now: 1_000 })).toBeNull();
  });

  it("rejects a token signed with a different secret", () => {
    const token = sealSession(demoInput(), { now: 1_000 });
    vi.stubEnv("SESSION_SECRET", OTHER_SECRET);

    expect(unsealSession(token, { now: 1_000 })).toBeNull();
  });

  it("rejects validly signed payloads that are not sessions", () => {
    const token = sealOAuthTransaction(transactionInput(), { now: 1_000 });
    expect(unsealSession(token, { now: 1_000 })).toBeNull();
  });
});

describe("OAuth transaction tokens", () => {
  it("round-trips state and verifier and expires after ten minutes", () => {
    const token = sealOAuthTransaction(transactionInput(), { now: 2_000 });
    const tx = unsealOAuthTransaction(token, { now: 2_000 });

    expect(tx).toMatchObject({
      v: 1,
      state: "state-abc",
      redirectUri: "http://localhost:3000/api/auth/callback",
      domain: "valleyofthecommons.com",
      iat: 2_000,
      exp: 2_000 + OAUTH_TX_TTL_SECONDS,
    });
    expect(unsealOAuthTransaction(token, { now: 2_000 + OAUTH_TX_TTL_SECONDS })).toBeNull();
    expect(unsealSession(token, { now: 2_000 })).toBeNull();
  });

  it("rejects tampered transactions", () => {
    const token = sealOAuthTransaction(transactionInput(), { now: 2_000 });
    const [version, payload, signature] = token.split(".") as [string, string, string];
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    decoded.state = "attacker-state";
    const forged = Buffer.from(JSON.stringify(decoded), "utf8").toString("base64url");

    expect(unsealOAuthTransaction(`${version}.${forged}.${signature}`, { now: 2_000 })).toBeNull();
  });
});

describe("cookie helpers", () => {
  it("returns hardened cookie options", () => {
    expect(sessionCookieOptions(true)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });
    expect(oauthTransactionCookieOptions(false)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: OAUTH_TX_TTL_SECONDS,
    });

    const cleared = clearCookieOptions(true);
    expect(cleared).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: 0,
    });
    expect(cleared.expires?.getTime()).toBe(0);
  });

  it("reads tokens from a cookie store", () => {
    const sessionToken = sealSession(demoInput(), { now: 1_000 });
    const txToken = sealOAuthTransaction(transactionInput(), { now: 1_000 });
    const cookies = new Map([
      [SESSION_COOKIE_NAME, { value: sessionToken }],
      [OAUTH_TX_COOKIE_NAME, { value: txToken }],
    ]);
    const reader = { get: (name: string) => cookies.get(name) };

    expect(readSessionFromCookies(reader, { now: 1_000 })?.mode).toBe("demo");
    expect(readOAuthTransactionFromCookies(reader, { now: 1_000 })?.state).toBe("state-abc");
    expect(readSessionFromCookies({ get: () => undefined })).toBeNull();
  });
});

describe("production secret enforcement", () => {
  it("refuses to seal with a missing, placeholder, or short secret in production", () => {
    vi.stubEnv("NODE_ENV", "production");

    vi.stubEnv("SESSION_SECRET", "replace-with-32-byte-random-hex");
    expect(() => sealSession(demoInput())).toThrow(/SESSION_SECRET/);

    vi.stubEnv("SESSION_SECRET", "too-short");
    expect(() => sealSession(demoInput())).toThrow(/SESSION_SECRET/);

    vi.stubEnv("SESSION_SECRET", "");
    expect(() => sealSession(demoInput())).toThrow(/SESSION_SECRET/);

    vi.stubEnv("SESSION_SECRET", "a".repeat(64));
    const token = sealSession(demoInput(), { now: 1_000 });
    expect(unsealSession(token, { now: 1_000 })).not.toBeNull();
  });

  it("treats sessions as invalid instead of throwing when production config is bad", () => {
    const token = sealSession(demoInput(), { now: 1_000 });
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_SECRET", "replace-with-32-byte-random-hex");

    expect(unsealSession(token, { now: 1_000 })).toBeNull();
  });
});

describe("safeEqualString", () => {
  it("compares state values in constant time", () => {
    expect(safeEqualString("state-abc", "state-abc")).toBe(true);
    expect(safeEqualString("state-abc", "state-abd")).toBe(false);
    expect(safeEqualString("state-abc", "state-abc-longer")).toBe(false);
  });
});

describe("demo cookie footprint", () => {
  it("keeps the sealed demo session below the 4 KB cookie limit", () => {
    const token = sealSession(demoInput());
    expect(token.length).toBeLessThan(4096);
    expect(Buffer.byteLength(`${SESSION_COOKIE_NAME}=${token}`)).toBeLessThan(4096);
    expect(fallbackBelfryDiscovery("valleyofthecommons.com").domain).toBe(
      "valleyofthecommons.com",
    );
  });
});
