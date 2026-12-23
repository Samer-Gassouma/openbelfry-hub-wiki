import { describe, expect, it, vi } from "vitest";

import { fallbackHeaders } from "@/lib/fallback-fetch";

describe("fallbackHeaders", () => {
  it("is idempotent and keeps a single lowercase fallback token", () => {
    vi.stubEnv("FALLBACK_API_TOKEN", "test-fallback-token");

    const once = fallbackHeaders({
      "Content-Type": "application/json",
      "X-Custom": "value",
    });
    const twice = fallbackHeaders(once);

    const tokenKeys = Object.keys(twice).filter(
      (key) => key.toLowerCase() === "x-fallback-token",
    );
    expect(tokenKeys).toEqual(["x-fallback-token"]);
    expect(twice["x-fallback-token"]).toBe("test-fallback-token");
    expect(twice["content-type"]).toBe("application/json");
    expect(twice["x-custom"]).toBe("value");
  });
});
